SET LOCAL lock_timeout = '3s';

DROP INDEX social_launch_superseded_unreviewed_idx;

-- A day back at zero holds no slot, and 0183's check forbids it: the next payment writes it again.
DELETE FROM social_launch_post_quantum_quota WHERE used = 0;

ALTER TABLE social_launch_post_quantum_quota
  DROP CONSTRAINT social_launch_post_quantum_quota_used_check,
  ADD CONSTRAINT social_launch_post_quantum_quota_used_check CHECK (used BETWEEN 1 AND 10);
