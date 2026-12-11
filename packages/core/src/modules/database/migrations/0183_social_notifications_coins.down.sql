DROP INDEX IF EXISTS social_notifications_live_page_idx;
ALTER TABLE social_notifications
  DROP CONSTRAINT social_notifications_subject_required,
  ADD CONSTRAINT social_notifications_presale_required
    CHECK ((kind = 'referral_paid') = (presale_id IS NULL)) NOT VALID,
  DROP CONSTRAINT social_notifications_kind_check,
  ADD CONSTRAINT social_notifications_kind_check
    CHECK (kind IN ('fill', 'follow', 'claim', 'funded', 'soon', 'unlock', 'call_up', 'referral_paid')) NOT VALID,
  DROP COLUMN launch_id;
