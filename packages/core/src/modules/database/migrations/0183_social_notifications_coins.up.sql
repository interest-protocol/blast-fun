-- V2 notifications are about coins, not sales (Jose, 2026-12-11).
--
-- V2 launches bonding curves and no presales, so a notification now names the
-- coin's Blast launch, which is also its page (`/coin/<launch_id>`).
-- `presale_id` stays for the rows written before this; the reads
-- (`notifications/store.ts`) no longer return them, and retention clears them
-- on its own schedule.
--
-- The kind set gains `graduated`: a curve filled and the coin trades on a
-- pool. The presale-only kinds (`fill`, `claim`, `funded`, `soon`, `unlock`)
-- stay in the check so the rows already written keep passing it; the worker
-- stops writing them.
--
-- A row now names a sale, a launch, or neither when it is about neither
-- (`referral_paid`).
ALTER TABLE social_notifications
  ADD COLUMN launch_id TEXT CHECK (launch_id ~ '^0x[0-9a-f]{64}$'),
  DROP CONSTRAINT social_notifications_kind_check,
  ADD CONSTRAINT social_notifications_kind_check
    CHECK (kind IN ('fill', 'follow', 'claim', 'funded', 'soon', 'unlock', 'call_up', 'referral_paid', 'graduated')) NOT VALID,
  DROP CONSTRAINT social_notifications_presale_required,
  ADD CONSTRAINT social_notifications_subject_required
    CHECK ((kind = 'referral_paid') = (presale_id IS NULL AND launch_id IS NULL)) NOT VALID;
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_kind_check;
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_subject_required;

-- The page read asks for one account's live kinds, newest first.
CREATE INDEX social_notifications_live_page_idx
  ON social_notifications (account_id, occurred_at_ms DESC, notification_id DESC)
  WHERE launch_id IS NOT NULL;
