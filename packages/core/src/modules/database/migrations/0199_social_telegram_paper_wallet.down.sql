SET LOCAL lock_timeout = '3s';
LOCK TABLE social_telegram_orders IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM social_telegram_orders
    WHERE mode = 'paper' AND status IN ('open', 'reviewed', 'simulating')
      AND expires_at > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'Let pending Telegram paper approvals expire before removing wallet verification.';
  END IF;
END $$;
ALTER TABLE social_telegram_orders DROP COLUMN paper_wallet_generation;
