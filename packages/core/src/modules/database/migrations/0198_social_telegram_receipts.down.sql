SET LOCAL lock_timeout = '3s';
LOCK TABLE social_telegram_orders IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_telegram_orders WHERE receipt_pending_since IS NOT NULL) THEN
    RAISE EXCEPTION 'Drain pending Telegram receipts before removing the delivery queue.';
  END IF;
END $$;
ALTER TABLE social_telegram_orders DROP COLUMN receipt_pending_since;
