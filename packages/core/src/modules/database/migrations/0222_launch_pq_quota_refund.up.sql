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
-- A draft already launched spent the ticket, so its creations need no second look.
UPDATE social_launch_superseded_plans s SET next_check_at = now()
WHERE s.outcome = 'void' AND s.next_check_at IS NULL
  AND (s.step = 'create_launch' OR (s.step = 'publish_coin' AND s.reason = 'abandoned'))
  AND NOT EXISTS (SELECT 1 FROM social_launch_drafts d WHERE d.draft_id = s.draft_id AND d.published_launch_id IS NOT NULL);
