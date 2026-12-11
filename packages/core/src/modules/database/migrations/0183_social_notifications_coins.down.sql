-- A row that names a launch is one only V2 wrote, and it has no meaning
-- without `launch_id`: the V1 reader identifies a notification by its
-- presale, and these have none. Dropping the column alone would leave rows
-- that no reader can render and that the restored checks forbid, so they go
-- with it. This loses those notifications and their read state, which is the
-- honest cost of going back; nothing else in the table is touched.
DELETE FROM social_notifications WHERE launch_id IS NOT NULL;

ALTER TABLE social_notifications
  DROP CONSTRAINT social_notifications_subject_required,
  ADD CONSTRAINT social_notifications_presale_required
    CHECK ((kind = 'referral_paid') = (presale_id IS NULL)) NOT VALID,
  DROP CONSTRAINT social_notifications_kind_check,
  ADD CONSTRAINT social_notifications_kind_check
    CHECK (kind IN ('fill', 'follow', 'claim', 'funded', 'soon', 'unlock', 'call_up', 'referral_paid')) NOT VALID,
  DROP COLUMN launch_id;

-- The rows that could have broken either restored check are gone, so prove it
-- rather than leaving both NOT VALID for a later migration to trip over.
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_presale_required;
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_kind_check;
