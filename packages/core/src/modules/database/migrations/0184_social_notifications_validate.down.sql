-- Postgres cannot un-validate a constraint, so going back means replacing each
-- one with an identical `NOT VALID` copy: the same rule on new rows, without
-- the proof about the rows already there. That is exactly 0183's state, which
-- is what this reverses to. No scan, and the definitions are copied from 0183.
ALTER TABLE social_notifications
  DROP CONSTRAINT social_notifications_launch_id_check,
  ADD CONSTRAINT social_notifications_launch_id_check
    CHECK (launch_id IS NULL OR launch_id ~ '^0x[0-9a-f]{64}$') NOT VALID,
  DROP CONSTRAINT social_notifications_kind_check,
  ADD CONSTRAINT social_notifications_kind_check
    CHECK (kind IN ('fill', 'follow', 'claim', 'funded', 'soon', 'unlock', 'call_up', 'referral_paid', 'graduated')) NOT VALID,
  DROP CONSTRAINT social_notifications_subject_required,
  ADD CONSTRAINT social_notifications_subject_required
    CHECK ((kind = 'referral_paid') = (presale_id IS NULL AND launch_id IS NULL)) NOT VALID;
