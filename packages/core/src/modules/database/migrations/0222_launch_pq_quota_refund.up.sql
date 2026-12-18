-- A refunded post-quantum publishing payment gives its daily slot back (#596 box 3, owner ruling
-- 2026-12-18). `store.ts` (`unwindRefundedPublication`) takes one off the day the payment was
-- charged to, in the transaction that unwinds the draft. 0183 allowed `used` from 1 to 10, so a
-- day whose only payment was refunded could not be written: zero is allowed now. The daily cap is
-- unchanged.
--
-- The table holds one row per UTC day, so validating the check scans next to nothing.
SET LOCAL lock_timeout = '3s';

ALTER TABLE social_launch_post_quantum_quota
  DROP CONSTRAINT social_launch_post_quantum_quota_used_check,
  ADD CONSTRAINT social_launch_post_quantum_quota_used_check CHECK (used BETWEEN 0 AND 10);
