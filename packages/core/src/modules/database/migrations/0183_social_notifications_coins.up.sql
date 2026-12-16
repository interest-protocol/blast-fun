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
-- Every constraint here goes on `NOT VALID`, and 0184 validates them. The
-- runner wraps one file in one transaction (`migrations.ts`), so the
-- `ACCESS EXCLUSIVE` lock this `ALTER TABLE` takes would be held through any
-- scan in the same file: notification reads and writes would wait for it, for
-- as long as the table's retained rows take to scan. On `NOT VALID` nothing is
-- scanned here, new rows are still checked, and 0184's `VALIDATE` takes only
-- `SHARE UPDATE EXCLUSIVE`, which readers and writers do not wait on.
--
-- The launch-id format is a named constraint for the same reason: an inline
-- `CHECK` in `ADD COLUMN` is validated on the spot.
ALTER TABLE social_notifications
  ADD COLUMN launch_id TEXT,
  ADD CONSTRAINT social_notifications_launch_id_check
    CHECK (launch_id IS NULL OR launch_id ~ '^0x[0-9a-f]{64}$') NOT VALID,
  DROP CONSTRAINT social_notifications_kind_check,
  ADD CONSTRAINT social_notifications_kind_check
    CHECK (kind IN ('fill', 'follow', 'claim', 'funded', 'soon', 'unlock', 'call_up', 'referral_paid', 'graduated')) NOT VALID,
  DROP CONSTRAINT social_notifications_presale_required,
  ADD CONSTRAINT social_notifications_subject_required
    CHECK ((kind = 'referral_paid') = (presale_id IS NULL AND launch_id IS NULL)) NOT VALID;

