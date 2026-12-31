-- A Sui account can replace its key and keep its address. A wallet session
-- now says which key opened it and when that key is due to be checked again
-- on chain, so a session opened with a replaced key ends
-- (`checkSessionSigner`).
--
-- Runs before the API that reads these columns; the API before it keeps
-- working. Sessions that are open today, and those a Privy caller opens for a
-- linked wallet, name no key: they have neither value and are not checked.
--
-- `NOT VALID`, and 0251 validates them, so that no sign-in waits for a scan
-- of the table (0213, 0214).
SET LOCAL lock_timeout = '3s';

ALTER TABLE social_wallet_sessions
  ADD COLUMN signer_address TEXT,
  ADD COLUMN signer_check_at TIMESTAMPTZ,
  ADD CONSTRAINT social_wallet_sessions_signer_address CHECK (signer_address ~ '^0x[0-9a-f]{64}$') NOT VALID,
  ADD CONSTRAINT social_wallet_sessions_signer CHECK ((signer_address IS NULL) = (signer_check_at IS NULL)) NOT VALID;

-- Only an open session needs its key. Ending one, for whatever reason (a
-- sign-out, an unlinked wallet, a deleted account), forgets which key it was.
CREATE FUNCTION social_wallet_sessions_forget_signer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.signer_address := NULL;
  NEW.signer_check_at := NULL;
  RETURN NEW;
END
$$;

CREATE TRIGGER social_wallet_sessions_forget_signer
BEFORE UPDATE ON social_wallet_sessions
FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL AND NEW.signer_address IS NOT NULL)
EXECUTE FUNCTION social_wallet_sessions_forget_signer();
