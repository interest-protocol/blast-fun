SET LOCAL lock_timeout = '3s';

-- A grant can disappear through web cancellation, /disconnect or account
-- deletion. Queue only the old actor reference in the same commit, including
-- when the API has no Worker credentials. Never carry chat or wallet details.
CREATE TABLE social_telegram_revocations (
  bot_id TEXT NOT NULL,
  grant_id UUID PRIMARY KEY,
  retry_at TIMESTAMPTZ NOT NULL DEFAULT (statement_timestamp() + interval '1 minute')
);
CREATE INDEX social_telegram_revocations_due ON social_telegram_revocations (bot_id, retry_at, grant_id);

CREATE FUNCTION public.enqueue_telegram_revocation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public.social_telegram_revocations (bot_id, grant_id)
    VALUES (OLD.bot_id, OLD.grant_id) ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.enqueue_telegram_revocation() FROM PUBLIC;
CREATE TRIGGER telegram_revocation AFTER DELETE ON social_telegram_links
  FOR EACH ROW WHEN (OLD.grant_id IS NOT NULL)
  EXECUTE FUNCTION public.enqueue_telegram_revocation();
REVOKE ALL ON TABLE social_telegram_revocations FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE (retry_at), DELETE ON TABLE social_telegram_revocations TO blast_web;
