-- Refused once an account was erased: its row here is the person's only way back to their wallet, and the pictures still in
-- storage are listed nowhere else. An account whose week is running opens again.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_account_deletions WHERE erased_at IS NOT NULL) OR EXISTS (SELECT 1 FROM social_erased_media) THEN
    RAISE EXCEPTION 'an account was erased, so 0241 stays' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
END
$$;
UPDATE social_accounts a SET deleted_at = NULL, privacy = d.privacy, sharing_since = d.sharing_since,
    portfolio_public = d.portfolio_public, sui_address = d.sui_address
  FROM social_account_deletions d WHERE d.account_id = a.account_id;

DROP FUNCTION social_erase_due_accounts(integer);
DROP FUNCTION social_erase_account(uuid);

CREATE OR REPLACE FUNCTION mission_control_guard_profile_identity()
 RETURNS trigger
 LANGUAGE plpgsql
AS $$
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
    NEW.callsign,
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

CREATE OR REPLACE FUNCTION mission_control_guard_card_identity()
 RETURNS trigger
 LANGUAGE plpgsql
AS $$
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
    NEW.card_record,
    NEW.created_at
  ) THEN
    RAISE EXCEPTION 'card identity record is immutable'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'mission_control_card_identity_immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP FUNCTION mission_control_erasing_profile(uuid, regclass);
UPDATE mission_control_reserved_callsigns SET category = 'custom' WHERE category = 'deleted';
ALTER TABLE mission_control_reserved_callsigns DROP CONSTRAINT mission_control_reserved_callsigns_category_check;
ALTER TABLE mission_control_reserved_callsigns ADD CONSTRAINT mission_control_reserved_callsigns_category_check
  CHECK (category IN ('app', 'legal', 'callback', 'system', 'staff', 'custom'));
DROP TABLE social_erased_media;
DROP TABLE social_account_deletions;
