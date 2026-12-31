-- Postgres cannot un-validate a constraint, so going back replaces both with
-- identical `NOT VALID` copies, 0248's state. No scan.
SET LOCAL lock_timeout = '3s';

ALTER TABLE social_wallet_sessions
  DROP CONSTRAINT social_wallet_sessions_signer_address,
  DROP CONSTRAINT social_wallet_sessions_signer,
  ADD CONSTRAINT social_wallet_sessions_signer_address CHECK (signer_address ~ '^0x[0-9a-f]{64}$') NOT VALID,
  ADD CONSTRAINT social_wallet_sessions_signer CHECK (
    (signer_address IS NULL) = (signer_check_at IS NULL)
    AND (signer_address IS NOT NULL OR (signer_refuse_at IS NULL AND signer_claimed_until IS NULL))
  ) NOT VALID;
