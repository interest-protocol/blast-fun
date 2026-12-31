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
  -- A due check has until then to answer, however often it is started: later the session is refused, not ended.
  ADD COLUMN signer_refuse_at TIMESTAMPTZ,
  -- The check that is running, named by when it gives up its place. Only that one may write its answer.
  ADD COLUMN signer_claimed_until TIMESTAMPTZ,
  ADD CONSTRAINT social_wallet_sessions_signer_address CHECK (signer_address ~ '^0x[0-9a-f]{64}$') NOT VALID,
  ADD CONSTRAINT social_wallet_sessions_signer CHECK (
    (signer_address IS NULL) = (signer_check_at IS NULL)
    AND (signer_address IS NOT NULL OR (signer_refuse_at IS NULL AND signer_claimed_until IS NULL))
  ) NOT VALID;

-- Only an open session needs its key. Ending one, for whatever reason (a
-- sign-out, an unlinked wallet, a deleted account), forgets which key it was.
CREATE FUNCTION social_wallet_sessions_forget_signer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.signer_address := NULL;
  NEW.signer_check_at := NULL;
  NEW.signer_refuse_at := NULL;
  NEW.signer_claimed_until := NULL;
  RETURN NEW;
END
$$;

CREATE TRIGGER social_wallet_sessions_forget_signer
BEFORE UPDATE ON social_wallet_sessions
FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL AND NEW.signer_address IS NOT NULL)
EXECUTE FUNCTION social_wallet_sessions_forget_signer();

-- 0241 ends the sessions of the wallets in `social_account_wallets` only. An account's other addresses (the sources
-- `readAccountAddresses` reads) would keep a session, and the key that opened it, after the account is erased.
-- An address that somebody else has too, an account that isn't deleted or a Mission Control profile without one yet
-- (`HOLDERS_BY_ADDRESS`), may be that person's session, so it goes on.
CREATE FUNCTION social_end_wallet_sessions(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  theirs text[];
  shared text[];
BEGIN
  SELECT array_agg(address) INTO theirs FROM (
    SELECT d.sui_address AS address FROM social_account_deletions d WHERE d.account_id = target AND d.sui_address IS NOT NULL
    UNION
    SELECT s.address FROM social_account_wallets s WHERE s.account_id = target
    UNION
    SELECT w.sui_address FROM social_accounts a
    JOIN mission_control_account_wallets w ON w.profile_id = a.profile_id
    WHERE a.account_id = target
    UNION
    SELECT e.address FROM social_accounts a
    JOIN presale_embedded_wallets e ON e.privy_did = a.privy_did
    WHERE a.account_id = target
    UNION
    SELECT e.address FROM social_accounts a
    JOIN mission_control_account_identities i ON i.profile_id = a.profile_id AND i.provider = 'privy'
    JOIN presale_embedded_wallets e ON e.privy_did = i.provider_subject
    WHERE a.account_id = target
  ) mine;
  -- The account being erased is a deleted one, so none of these is its own.
  SELECT array_agg(address) INTO shared FROM (
    SELECT o.sui_address AS address FROM social_accounts o
    WHERE o.sui_address = ANY(theirs) AND o.deleted_at IS NULL
    UNION
    SELECT s.address FROM social_account_wallets s
    JOIN social_accounts o ON o.account_id = s.account_id
    WHERE s.address = ANY(theirs) AND o.deleted_at IS NULL
    UNION
    SELECT w.sui_address FROM mission_control_account_wallets w
    LEFT JOIN social_accounts o ON o.profile_id = w.profile_id
    WHERE w.sui_address = ANY(theirs) AND o.deleted_at IS NULL
    UNION
    SELECT e.address FROM presale_embedded_wallets e
    LEFT JOIN social_accounts own ON own.privy_did = e.privy_did
    LEFT JOIN mission_control_account_identities i ON i.provider = 'privy' AND i.provider_subject = e.privy_did
    LEFT JOIN social_accounts member ON member.profile_id = i.profile_id
    WHERE e.address = ANY(theirs) AND own.deleted_at IS NULL AND member.deleted_at IS NULL
      AND (own.account_id IS NOT NULL OR i.profile_id IS NOT NULL)
  ) others;
  UPDATE social_wallet_sessions SET revoked_at = GREATEST(statement_timestamp(), created_at)
    WHERE revoked_at IS NULL AND wallet_address = ANY(theirs) AND wallet_address <> ALL(COALESCE(shared, '{}'));
  -- `social_erase_account` removes these links next, and would end the sessions of the wallets it finds in them.
  DELETE FROM social_account_wallets WHERE account_id = target AND kind <> 'embedded' AND address = ANY(shared);
END
$$;
REVOKE ALL ON FUNCTION social_end_wallet_sessions(uuid) FROM PUBLIC, blast_web, blast_watcher;

-- As in 0241, with those sessions ended first. The worker's one call: erases up to `batch` due accounts, each on its own, and frees names reserved a year ago.
CREATE OR REPLACE FUNCTION social_erase_due_accounts(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  due uuid;
  erased integer := 0;
BEGIN
  DELETE FROM mission_control_reserved_callsigns WHERE category = 'deleted' AND created_at < now() - interval '1 year';
  FOR due IN SELECT account_id FROM social_account_deletions
    WHERE erased_at IS NULL AND erase_after <= now() AND (retry_at IS NULL OR retry_at <= now())
    ORDER BY erase_after LIMIT batch FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      PERFORM social_end_wallet_sessions(due);
      PERFORM social_erase_account(due);
      erased := erased + 1;
    -- OTHERS leaves out a statement that ran out of time, which would come first again on every pass.
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      -- The code only: a message can quote the person's data.
      UPDATE social_account_deletions SET retry_at = now() + interval '1 hour', last_error = SQLSTATE WHERE account_id = due;
    END;
  END LOOP;
  RETURN erased;
END
$$;
