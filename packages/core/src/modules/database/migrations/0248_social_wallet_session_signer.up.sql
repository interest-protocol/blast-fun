-- A Sui account can replace its key and keep its address. A wallet session
-- now says which key opened it and when that key is due to be checked again
-- on chain, so a session opened with a replaced key ends
-- (`liveWalletSession`).
--
-- Runs before the API that reads these columns; the API before it keeps
-- working. Sessions that are open today, and those a Privy caller opens for a
-- linked wallet, name no key: they have neither value and are not checked.
SET LOCAL lock_timeout = '3s';

ALTER TABLE social_wallet_sessions
  ADD COLUMN signer_address TEXT CHECK (signer_address ~ '^0x[0-9a-f]{64}$'),
  ADD COLUMN signer_check_at TIMESTAMPTZ,
  ADD CONSTRAINT social_wallet_sessions_signer CHECK ((signer_address IS NULL) = (signer_check_at IS NULL));
