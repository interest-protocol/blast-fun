SET LOCAL lock_timeout = '3s';

-- The rule before 0235 has no place for a member's own handle, and dropping one would break the links to it.
-- Rolling back while one exists stops here and changes nothing. No handle can change until the end.
LOCK TABLE social_accounts IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_accounts WHERE profile_id IS NOT NULL AND callsign IS NOT NULL)
    OR EXISTS (SELECT 1 FROM social_callsign_aliases h JOIN social_accounts a ON a.account_id = h.account_id WHERE a.profile_id IS NOT NULL) THEN
    RAISE EXCEPTION 'cannot roll back while a Season Zero member has or had a handle of their own';
  END IF;
END;
$$;

CREATE OR REPLACE VIEW social_account_search AS
SELECT
  COALESCE(p.callsign, a.callsign) AS callsign,
  COALESCE(a.display_name, p.display_name) AS display_name,
  CASE a.picture
    WHEN 'upload' THEN a.picture_url
    WHEN 'none' THEN NULL
    ELSE CASE WHEN a.profile_id IS NULL THEN a.x_avatar_url ELSE COALESCE(p.avatar_reference, p.x_avatar_reference) END
  END AS avatar_url,
  CASE WHEN a.profile_id IS NULL THEN a.x_subject IS NOT NULL ELSE p.x_subject IS NOT NULL END AS verified,
  lower(COALESCE(a.callsign, '') || ' ' || COALESCE(a.display_name, '')) AS haystack
FROM social_accounts a
LEFT JOIN LATERAL (
  SELECT mp.callsign, mp.display_name, mp.avatar_reference, mp.x_avatar_reference, mp.x_subject
  FROM mission_control_profiles mp WHERE mp.profile_id = a.profile_id LIMIT 1
) p ON TRUE
WHERE a.privacy = 'public'
UNION ALL
SELECT
  p.callsign AS callsign,
  COALESCE(a.display_name, p.display_name) AS display_name,
  CASE a.picture
    WHEN 'upload' THEN a.picture_url
    WHEN 'none' THEN NULL
    ELSE COALESCE(p.avatar_reference, p.x_avatar_reference)
  END AS avatar_url,
  p.x_subject IS NOT NULL AS verified,
  lower(p.callsign || ' ' || COALESCE(p.display_name, '')) AS haystack
FROM mission_control_profiles p
LEFT JOIN LATERAL (
  SELECT sa.account_id, sa.display_name, sa.picture, sa.picture_url, sa.privacy
  FROM social_accounts sa WHERE sa.profile_id = p.profile_id LIMIT 1
) a ON TRUE
WHERE a.account_id IS NULL OR a.privacy = 'public';

CREATE OR REPLACE VIEW social_account_callsigns AS
SELECT a.account_id, p.callsign
FROM social_accounts a JOIN mission_control_profiles p ON p.profile_id = a.profile_id
WHERE a.deleted_at IS NULL
UNION ALL
SELECT account_id, callsign FROM social_accounts WHERE profile_id IS NULL AND deleted_at IS NULL
UNION ALL
SELECT h.account_id, h.callsign FROM social_callsign_aliases h
JOIN social_accounts a ON a.account_id = h.account_id WHERE h.callsign <> a.callsign AND a.deleted_at IS NULL;

CREATE OR REPLACE VIEW social_account_identities AS
SELECT
  a.account_id,
  COALESCE(p.callsign, a.callsign) AS callsign,
  COALESCE(a.display_name, p.display_name) AS display_name,
  CASE a.picture
    WHEN 'upload' THEN a.picture_url
    WHEN 'none' THEN NULL
    ELSE CASE WHEN a.profile_id IS NULL THEN a.x_avatar_url ELSE COALESCE(p.avatar_reference, p.x_avatar_reference) END
  END AS avatar_url,
  CASE WHEN a.hide_x THEN NULL WHEN a.profile_id IS NULL THEN a.x_handle ELSE p.x_handle END AS x_handle,
  CASE WHEN a.profile_id IS NULL THEN a.x_subject IS NOT NULL ELSE p.x_subject IS NOT NULL END AS verified
FROM social_accounts a
LEFT JOIN mission_control_profiles p ON p.profile_id = a.profile_id
WHERE a.deleted_at IS NULL;

CREATE OR REPLACE FUNCTION social_reject_taken_callsign()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  candidate TEXT;
BEGIN
  IF NEW.callsign IS NULL THEN
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'a callsign is written under READ COMMITTED only'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  -- Lock old and new names in the same order so a rename cannot release its old name to a racer.
  IF TG_TABLE_NAME = 'social_accounts' AND TG_OP = 'UPDATE' THEN
    FOR candidate IN SELECT DISTINCT name FROM unnest(ARRAY[OLD.callsign, NEW.callsign]) name ORDER BY name LOOP
      PERFORM pg_advisory_xact_lock(hashtext('callsign:' || candidate));
    END LOOP;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('callsign:' || NEW.callsign));
  END IF;
  IF EXISTS (SELECT 1 FROM mission_control_reserved_callsigns WHERE callsign = NEW.callsign) THEN
    RAISE EXCEPTION 'callsign is reserved'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_callsign_not_reserved';
  END IF;
  IF TG_TABLE_NAME = 'social_accounts' THEN
    PERFORM 1 FROM mission_control_profiles WHERE callsign = NEW.callsign
    UNION ALL
    SELECT 1 FROM social_callsign_aliases WHERE callsign = NEW.callsign AND account_id <> NEW.account_id;
  ELSE
    PERFORM 1 FROM social_accounts WHERE callsign = NEW.callsign
    UNION ALL
    SELECT 1 FROM social_callsign_aliases WHERE callsign = NEW.callsign;
  END IF;
  IF FOUND THEN
    RAISE EXCEPTION 'callsign is taken'
      USING ERRCODE = 'unique_violation', CONSTRAINT = TG_TABLE_NAME || '_callsign_taken';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE social_accounts
  DROP CONSTRAINT social_accounts_profile_or_callsign,
  ADD CONSTRAINT social_accounts_profile_or_callsign CHECK ((profile_id IS NULL) <> (callsign IS NULL));
