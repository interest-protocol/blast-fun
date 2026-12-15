SET LOCAL lock_timeout = '3s';
LOCK TABLE social_telegram_ai_access, social_telegram_ai_credits, social_telegram_ai_releases,
  social_telegram_ai_reservations, social_telegram_ai_usage IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM social_telegram_ai_access) OR EXISTS (SELECT FROM social_telegram_ai_credits)
    OR EXISTS (SELECT FROM social_telegram_ai_reservations) THEN
    RAISE EXCEPTION 'Preserve existing Telegram trial and paid access records before rollback';
  END IF;
END $$;
DROP TABLE social_telegram_ai_usage, social_telegram_ai_reservations,
  social_telegram_ai_releases, social_telegram_ai_credits, social_telegram_ai_access;
-- Keep the NOLOGIN role. Other databases in the cluster may depend on it.
REVOKE USAGE ON SCHEMA public FROM blast_telegram_payment;
