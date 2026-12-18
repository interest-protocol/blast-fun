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

-- 0218's sweep shipped before anything could adopt a digest, so a creation or an abandoned first
-- step it settled `void` was never compared with a draft that could take it. Read each once more
-- from the chain: a landing is then attached or reported, and any other verdict leaves it void.
-- Drafts already launched are included: the creation that launched one may be a replaced one, and
-- adopting it is what gives the draft back the first buy that executed.
UPDATE social_launch_superseded_plans SET next_check_at = now()
WHERE outcome = 'void' AND next_check_at IS NULL
  AND (step = 'create_launch' OR (step = 'publish_coin' AND reason = 'abandoned'));

-- Landed rows nobody has judged (`store.ts`, `UNREVIEWED_SQL`), for the sweep's claim every minute.
-- The process 0218 shipped with can still write one after this migration and until the code that
-- judges them replaces it, so they are found by this index rather than requeued here once.
CREATE INDEX social_launch_superseded_unreviewed_idx ON social_launch_superseded_plans (superseded_at)
  WHERE next_check_at IS NULL AND outcome = 'landed' AND NOT COALESCE(landed ? 'reviewed', false);
