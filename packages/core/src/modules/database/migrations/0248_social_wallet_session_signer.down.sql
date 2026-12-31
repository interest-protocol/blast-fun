SET LOCAL lock_timeout = '3s';

DROP TRIGGER social_wallet_sessions_forget_signer ON social_wallet_sessions;
DROP FUNCTION social_wallet_sessions_forget_signer();

ALTER TABLE social_wallet_sessions
  DROP CONSTRAINT social_wallet_sessions_signer,
  DROP CONSTRAINT social_wallet_sessions_signer_address,
  DROP COLUMN signer_check_at,
  DROP COLUMN signer_address;
