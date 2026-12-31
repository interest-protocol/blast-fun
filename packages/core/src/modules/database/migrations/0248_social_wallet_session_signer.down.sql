SET LOCAL lock_timeout = '3s';

ALTER TABLE social_wallet_sessions
  DROP CONSTRAINT social_wallet_sessions_signer,
  DROP COLUMN signer_check_at,
  DROP COLUMN signer_address;
