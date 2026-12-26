-- Who owns which wallet, for blast-infra's account-level all-time PnL ranking
-- (`chain_read_v1.account_pnl_rank`, infra Release C; Jose, 2026-12-18: one ranking that the
-- leaderboard and Smart Money both read, every account counted once across its wallets).
--
-- One row per owned address, by the web's own rule (`social_wallet_owners`, 0171: the earliest
-- link, and an address two accounts claim belongs to neither). An unlinked wallet's row goes;
-- from then on it counts as a wallet with no account. `listed` is the leaderboard's rule: a live
-- (not closed) account with a callsign. Unlisted accounts still rank as accounts; the board
-- shows the listed ones.
--
-- The view runs as its owner (no `security_invoker`, as 0180), so infra's reader needs SELECT on
-- it alone. That is why it repeats `social_wallet_owners`' rule instead of reading that view:
-- 0171's view is `security_invoker`, so read through here it would check infra's role against
-- the wallet tables. The home integration test holds the two to the same rows.
SET LOCAL lock_timeout = '3s';

CREATE VIEW social_account_wallet_links WITH (security_barrier) AS
SELECT o.account_id,
       o.address,
       floor(extract(epoch FROM o.linked_at) * 1000)::bigint AS linked_at_ms,
       (a.deleted_at IS NULL AND a.privacy <> 'private' AND i.callsign IS NOT NULL) AS listed
FROM (
  SELECT address, account_id, linked_at
  FROM (
    SELECT
      linked.*,
      row_number() OVER (PARTITION BY address ORDER BY linked_at, source) AS rank,
      min(account_id::text) OVER (PARTITION BY address) = max(account_id::text) OVER (PARTITION BY address) AS sole
    FROM (
      SELECT w.sui_address AS address, a.account_id, w.verified_at AS linked_at, 'mission_control'::text AS source
      FROM mission_control_account_wallets w
      JOIN social_accounts a ON a.profile_id = w.profile_id AND a.deleted_at IS NULL
      UNION ALL
      SELECT e.address, a.account_id, e.resolved_at, 'presale_embedded'
      FROM presale_embedded_wallets e
      JOIN social_accounts a ON a.privy_did = e.privy_did AND a.deleted_at IS NULL
      UNION ALL
      SELECT e.address, a.account_id, e.resolved_at, 'presale_embedded'
      FROM presale_embedded_wallets e
      JOIN mission_control_account_identities i ON i.provider = 'privy' AND i.provider_subject = e.privy_did
      JOIN social_accounts a ON a.profile_id = i.profile_id AND a.deleted_at IS NULL
      UNION ALL
      SELECT w.address, w.account_id, w.verified_at, 'social'
      FROM social_account_wallets w
      JOIN social_accounts a ON a.account_id = w.account_id AND a.deleted_at IS NULL
    ) AS linked
  ) AS ranked
  WHERE rank = 1 AND sole
) AS o
JOIN social_accounts a ON a.account_id = o.account_id
JOIN social_account_identities i ON i.account_id = o.account_id;

-- A revision that moves whenever a link, an unlink, a close or a callsign may have changed the
-- view, so infra polls one row instead of the whole view. A sequence: bumping it takes no lock,
-- so no linking transaction waits on another (a rolled-back statement still bumps it, which only
-- costs infra a refresh).
--
-- The revision is a hint, not a snapshot: `nextval` is not transactional, so it moves when the
-- linking statement runs, before that transaction commits, and a standby's `last_value` advances
-- in steps (sequence WAL is logged ahead). So infra reads both on the primary, re-reads the view
-- once the revision has held still for a few seconds, and also refreshes on a timer regardless.
CREATE SEQUENCE social_account_wallet_links_revision_seq;
CREATE VIEW social_account_wallet_links_revision AS
SELECT last_value AS revision FROM social_account_wallet_links_revision_seq;

CREATE FUNCTION social_account_wallet_links_bump() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM nextval('public.social_account_wallet_links_revision_seq');
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION social_account_wallet_links_bump() FROM PUBLIC;

-- Updates count only on the columns the view reads; TRUNCATE (never done to these live tables) is not watched.
CREATE TRIGGER social_account_wallet_links_bump AFTER INSERT OR DELETE OR UPDATE OF account_id, address, verified_at ON social_account_wallets
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();
CREATE TRIGGER social_account_wallet_links_bump AFTER INSERT OR DELETE OR UPDATE OF profile_id, sui_address, verified_at ON mission_control_account_wallets
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();
CREATE TRIGGER social_account_wallet_links_bump AFTER INSERT OR DELETE OR UPDATE OF privy_did, address, resolved_at ON presale_embedded_wallets
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();
CREATE TRIGGER social_account_wallet_links_bump AFTER INSERT OR DELETE OR UPDATE OF provider, provider_subject, profile_id ON mission_control_account_identities
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();
CREATE TRIGGER social_account_wallet_links_bump AFTER INSERT OR DELETE ON social_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();
CREATE TRIGGER social_account_wallet_links_bump_update AFTER UPDATE OF deleted_at, privacy, callsign, profile_id, privy_did ON social_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();
CREATE TRIGGER social_account_wallet_links_bump AFTER UPDATE OF callsign ON mission_control_profiles
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();

REVOKE ALL ON social_account_wallet_links, social_account_wallet_links_revision, social_account_wallet_links_revision_seq FROM PUBLIC;
GRANT SELECT ON social_account_wallet_links, social_account_wallet_links_revision TO blast_indexer;
