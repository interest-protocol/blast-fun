SET LOCAL lock_timeout = '3s';

-- Losing an unresolved submission could permit a second trade on a retry.
LOCK TABLE social_telegram_orders IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_telegram_orders WHERE status IN ('signing','submitted')) THEN
    RAISE EXCEPTION 'Reconcile outstanding Telegram trades before rollback';
  END IF;
END
$$;
DROP TABLE social_telegram_orders, social_telegram_alerts, social_telegram_wallets;
