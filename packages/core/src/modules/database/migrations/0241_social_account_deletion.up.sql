-- Deleting an account (docs/social/iphone-app-server.md, "Deleting the account"; Jose, 2026-12-26: "Delete all,
-- keep the sign-in"). The web runtime hides the account at once and writes a row here. Seven days later the social
-- worker calls `social_erase_due_accounts`, which erases what we keep about the person.
--
-- The `social_accounts` row, its Privy id and the embedded wallet's row stay: they are the only way back to money that is
-- still in the wallet, and the keys of money records (trades, creator fees, referral income).
SET LOCAL lock_timeout = '3s';

CREATE TABLE social_account_deletions (
  account_id uuid PRIMARY KEY REFERENCES social_accounts (account_id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- The web runtime cannot write this column, so it cannot shorten the week. Counted from the insert, not from the start
  -- of its transaction.
  erase_after timestamptz NOT NULL DEFAULT clock_timestamp() + interval '168 hours',
  -- What closing the account changes, for a person who stops the deletion.
  privacy text NOT NULL CHECK (privacy IN ('public', 'private')),
  sharing_since timestamptz,
  portfolio_public boolean NOT NULL,
  sui_address text,
  erased_at timestamptz,
  -- A failed erasure waits an hour, so one account never holds up the others.
  retry_at timestamptz,
  last_error text
);
CREATE INDEX social_account_deletions_due_idx ON social_account_deletions (erase_after) WHERE erased_at IS NULL;

-- Uploaded pictures of erased accounts that are still in storage. Nothing removes them yet. On its own, because a person
-- who comes back loses their deletion row.
CREATE TABLE social_erased_media (
  url text PRIMARY KEY,
  erased_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON social_account_deletions, social_erased_media FROM PUBLIC;
GRANT SELECT, DELETE ON social_account_deletions TO blast_web;
GRANT INSERT (account_id, privacy, sharing_since, portfolio_public, sui_address) ON social_account_deletions TO blast_web;
GRANT SELECT ON social_account_deletions TO blast_watcher;

-- The old name stays reserved for a year, so nobody can pose as the person.
ALTER TABLE mission_control_reserved_callsigns DROP CONSTRAINT mission_control_reserved_callsigns_category_check;
ALTER TABLE mission_control_reserved_callsigns ADD CONSTRAINT mission_control_reserved_callsigns_category_check
  CHECK (category IN ('app', 'legal', 'callback', 'system', 'staff', 'custom', 'deleted'));

-- True only inside `social_erase_account`: the setting names the profile, and only the tables' owner, which that
-- function runs as, passes. A runtime role that sets it changes nothing.
CREATE FUNCTION mission_control_erasing_profile(profile uuid, guarded regclass) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(current_setting('blast.erasing_profile', true) = profile::text, false)
    AND current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = guarded)
$$;

-- As before, except that an erasure may replace the callsign.
CREATE OR REPLACE FUNCTION mission_control_guard_profile_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (
    OLD.privy_did,
    OLD.x_subject,
    OLD.sui_address,
    OLD.provider_wallet_reference,
    OLD.callsign,
    OLD.disclosure_version,
    OLD.disclosure_accepted_at
  ) IS DISTINCT FROM (
    NEW.privy_did,
    NEW.x_subject,
    NEW.sui_address,
    NEW.provider_wallet_reference,
    CASE WHEN public.mission_control_erasing_profile(OLD.profile_id, TG_RELID) THEN OLD.callsign ELSE NEW.callsign END,
    NEW.disclosure_version,
    NEW.disclosure_accepted_at
  ) THEN
    RAISE EXCEPTION 'profile identity, callsign, and disclosure evidence are immutable'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'mission_control_profiles_immutable_identity';
  END IF;
  RETURN NEW;
END;
$$;

-- As before, except that an erasure may take the name and the picture out of the card.
CREATE OR REPLACE FUNCTION mission_control_guard_card_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (
    OLD.card_id,
    OLD.profile_id,
    OLD.membership_id,
    OLD.record_schema,
    OLD.record_version,
    OLD.card_record,
    OLD.created_at
  ) IS DISTINCT FROM (
    NEW.card_id,
    NEW.profile_id,
    NEW.membership_id,
    NEW.record_schema,
    NEW.record_version,
    CASE WHEN NEW.card_record = OLD.card_record - 'callsign' - 'avatar'
      AND public.mission_control_erasing_profile(OLD.profile_id, TG_RELID) THEN OLD.card_record ELSE NEW.card_record END,
    NEW.created_at
  ) THEN
    RAISE EXCEPTION 'card identity record is immutable'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'mission_control_card_identity_immutable';
  END IF;
  RETURN NEW;
END;
$$;

-- Erases one account whose week is over. The caller holds its deletion row. It acts on nothing else.
CREATE FUNCTION social_erase_account(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  account social_accounts%ROWTYPE;
  names text[];
  released text;
BEGIN
  PERFORM 1 FROM social_account_deletions
    WHERE account_id = target AND erased_at IS NULL AND erase_after <= now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no deletion is due for this account' USING ERRCODE = 'object_not_in_prerequisite_state'; END IF;
  SELECT * INTO STRICT account FROM social_accounts WHERE account_id = target AND deleted_at IS NOT NULL FOR UPDATE;

  -- Every name the person had, locked in the order the callsign triggers use.
  SELECT array_agg(DISTINCT name ORDER BY name) INTO names FROM (
    SELECT account.callsign AS name
    UNION SELECT callsign FROM social_callsign_aliases WHERE account_id = target
    UNION SELECT callsign FROM mission_control_profiles WHERE profile_id = account.profile_id
  ) held WHERE name IS NOT NULL;
  FOREACH released IN ARRAY names LOOP
    PERFORM pg_advisory_xact_lock(hashtext('callsign:' || released));
  END LOOP;

  INSERT INTO social_erased_media (url)
    SELECT url FROM (
      SELECT account.picture_url AS url UNION SELECT account.profile_cover_url
      UNION SELECT logo_url FROM social_presale_drafts d WHERE d.account_id = target AND published_presale_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM social_presale_publish_approvals p WHERE p.draft_id = d.draft_id)
      UNION SELECT cover_url FROM social_presale_drafts d WHERE d.account_id = target AND published_presale_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM social_presale_publish_approvals p WHERE p.draft_id = d.draft_id)
    ) uploaded WHERE url IS NOT NULL
    ON CONFLICT DO NOTHING;

  -- What they wrote. A reported text stays as the report's evidence, shown to nobody. Hidden last, so one that is reported
  -- while this runs is hidden too.
  DELETE FROM social_whys w WHERE author_account_id = target AND NOT EXISTS (SELECT 1 FROM social_why_reports r WHERE r.why_id = w.why_id);
  UPDATE social_whys SET state = 'deleted', deleted_at = now() WHERE author_account_id = target AND state = 'active';
  DELETE FROM social_coin_theses t WHERE author_account_id = target
    AND NOT EXISTS (SELECT 1 FROM social_coin_thesis_reports r WHERE r.thesis_id = t.thesis_id);
  UPDATE social_coin_theses SET state = 'deleted', removed_at = now(), removed_by = 'author'
    WHERE author_account_id = target AND state = 'active';
  DELETE FROM social_coin_messages m WHERE (m.sender_account_id = target OR m.recipient_account_id = target)
    AND NOT EXISTS (SELECT 1 FROM social_account_reports r WHERE r.message_id = m.message_id);
  UPDATE social_coin_messages SET dismissed_at = now() WHERE dismissed_at IS NULL
    AND (sender_account_id = target OR recipient_account_id = target);
  DELETE FROM social_reactions WHERE account_id = target;

  -- Who and what they follow, and what they set. Other people's blocks of them stay.
  DELETE FROM social_follows WHERE follower_account_id = target OR (target_kind = 'account' AND target_id = target::text);
  DELETE FROM social_default_accounts WHERE account_id = target;
  DELETE FROM social_account_blocks WHERE blocker_account_id = target;
  DELETE FROM social_watchlist WHERE account_id = target;
  DELETE FROM social_history WHERE account_id = target;
  DELETE FROM social_notifications WHERE account_id = target OR actor_account_id = target;
  DELETE FROM social_notification_reads WHERE account_id = target;
  DELETE FROM social_notification_preferences WHERE account_id = target;
  DELETE FROM social_blast_workspace_writers WHERE account_id = target;
  DELETE FROM social_blast_workspaces WHERE account_id = target;
  DELETE FROM social_trader_pnl WHERE account_id = target;
  DELETE FROM social_portfolio_snapshots WHERE account_id = target;
  DELETE FROM social_portfolio_balance_observations WHERE account_id = target;
  DELETE FROM social_intents WHERE account_id = target;
  DELETE FROM presale_account_settings WHERE privy_did = account.privy_did;

  -- Drafts that never went on chain. One with a transaction prepared may have, so it stays.
  DELETE FROM social_presale_drafts d WHERE d.account_id = target AND published_presale_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM social_presale_publish_approvals p WHERE p.draft_id = d.draft_id);
  DELETE FROM social_launch_drafts WHERE account_id = target AND published_launch_id IS NULL AND publication IS NULL
    AND draft_id NOT IN (SELECT draft_id FROM social_launch_superseded_plans);

  -- Telegram. The link went when they asked for the deletion.
  DELETE FROM social_telegram_links WHERE account_id = target;
  UPDATE social_telegram_ai_access SET trial_telegram_id = NULL WHERE account_id = target;
  UPDATE social_telegram_orders SET telegram_id = '0' WHERE account_id = target;

  -- Their own wallets are free to use again. The embedded wallet is the money's, so it stays.
  UPDATE social_wallet_sessions SET revoked_at = GREATEST(statement_timestamp(), created_at)
    WHERE revoked_at IS NULL AND wallet_address IN (
      SELECT address FROM social_account_wallets WHERE account_id = target AND kind <> 'embedded');
  DELETE FROM social_account_wallets WHERE account_id = target AND kind <> 'embedded';

  UPDATE social_referral_reservations SET x_handle = 'deleted', display_name = 'deleted' WHERE owner_account_id = target;

  -- Columns not named here hold no personal data, or cannot change (who referred them).
  UPDATE social_accounts SET
    callsign = 'gone_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
    display_name = NULL, x_subject = NULL, x_handle = NULL, x_display_name = NULL, x_avatar_url = NULL,
    picture = NULL, picture_url = NULL, profile_cover_url = NULL, bio = NULL, links = NULL, profile_updated_at = NULL,
    onboarding_shown_at = NULL, onboarded_at = NULL, default_follows_applied_at = NULL, launch_code_follow_applied_at = NULL,
    commit_too_coin_type = NULL, explorer = DEFAULT, sound = NULL, hide_x = DEFAULT, right_click_buy = DEFAULT,
    withdrawal_undo = DEFAULT, blast_mode_confirm_actions = DEFAULT, trade_presets_buy = NULL, trade_presets_sell = NULL,
    shell_theme = NULL, shell_rail_mini = NULL, shell_aside_collapsed = NULL, shell_amounts_hidden = NULL,
    shell_hide_small_balances = NULL, shell_recap_pinned = NULL
    WHERE account_id = target;

  IF account.profile_id IS NOT NULL THEN
    PERFORM set_config('blast.erasing_profile', account.profile_id::text, true);
    UPDATE mission_control_profiles SET callsign = 'gone_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
      x_handle = NULL, x_display_name = NULL, x_avatar_reference = NULL, display_name = NULL, avatar_reference = NULL
      WHERE profile_id = account.profile_id;
    UPDATE mission_control_cards SET card_record = card_record - 'callsign' - 'avatar', published_at = NULL
      WHERE profile_id = account.profile_id;
    PERFORM set_config('blast.erasing_profile', '', true);
    UPDATE mission_control_invitation_allocations SET telegram_username = 'gone_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
      WHERE profile_id = account.profile_id AND telegram_username IS NOT NULL;
    DELETE FROM mission_control_owner_projection WHERE profile_id = account.profile_id::text;
    DELETE FROM mission_control_account_wallets WHERE profile_id = account.profile_id AND wallet_kind <> 'embedded';
    UPDATE mission_control_account_wallets SET is_primary = true WHERE profile_id = account.profile_id AND wallet_kind = 'embedded';
    UPDATE mission_control_member_sessions SET revoked_at = GREATEST(statement_timestamp(), created_at)
      WHERE profile_id = account.profile_id AND revoked_at IS NULL;
  END IF;

  DELETE FROM social_callsign_aliases WHERE account_id = target;
  INSERT INTO mission_control_reserved_callsigns (callsign, category)
    SELECT name, 'deleted' FROM unnest(names) name ON CONFLICT DO NOTHING;

  UPDATE social_account_deletions SET erased_at = now(), sui_address = NULL, retry_at = NULL, last_error = NULL
    WHERE account_id = target;
END
$$;

-- The worker's one call: erases up to `batch` due accounts, each on its own, and frees names reserved a year ago.
CREATE FUNCTION social_erase_due_accounts(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  due uuid;
  erased integer := 0;
BEGIN
  DELETE FROM mission_control_reserved_callsigns WHERE category = 'deleted' AND created_at < now() - interval '1 year';
  FOR due IN SELECT account_id FROM social_account_deletions
    WHERE erased_at IS NULL AND erase_after <= now() AND (retry_at IS NULL OR retry_at <= now())
    ORDER BY erase_after LIMIT batch FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      PERFORM social_erase_account(due);
      erased := erased + 1;
    -- OTHERS leaves out a statement that ran out of time, which would come first again on every pass.
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      -- The code only: a message can quote the person's data.
      UPDATE social_account_deletions SET retry_at = now() + interval '1 hour', last_error = SQLSTATE WHERE account_id = due;
    END;
  END LOOP;
  RETURN erased;
END
$$;

REVOKE ALL ON FUNCTION social_erase_account(uuid), social_erase_due_accounts(integer) FROM PUBLIC, blast_web, blast_watcher;
GRANT EXECUTE ON FUNCTION social_erase_due_accounts(integer) TO blast_watcher;
