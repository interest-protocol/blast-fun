SET LOCAL lock_timeout = '3s';

DROP TRIGGER social_wallet_sessions_forget_signer ON social_wallet_sessions;
DROP FUNCTION social_wallet_sessions_forget_signer();

ALTER TABLE social_wallet_sessions
  DROP CONSTRAINT social_wallet_sessions_signer,
  DROP CONSTRAINT social_wallet_sessions_signer_address,
  DROP COLUMN signer_claimed_until,
  DROP COLUMN signer_refuse_at,
  DROP COLUMN signer_check_at,
  DROP COLUMN signer_address;

-- 0241's own.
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

DROP FUNCTION social_end_wallet_sessions(uuid);
