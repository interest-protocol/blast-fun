SET LOCAL lock_timeout = '3s';

-- "Hide my X" in Edit profile. The X account stays linked and the verified mark stays: only its handle leaves
-- the public identity. The owner's own reads (`accounts/repository.ts`) and a coin's X fee recipient do not
-- come from this view.
ALTER TABLE social_accounts
  ADD COLUMN hide_x BOOLEAN NOT NULL DEFAULT false;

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
