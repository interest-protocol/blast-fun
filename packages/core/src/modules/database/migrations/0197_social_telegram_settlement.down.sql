SET LOCAL lock_timeout = '3s';
LOCK TABLE social_telegram_orders IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_telegram_orders WHERE settled_checkpoint IS NOT NULL) THEN
    RAISE EXCEPTION 'Preserve verified Telegram receipts. Disable reconciliation and leave the additive columns in place.';
  END IF;
END $$;
ALTER TABLE social_telegram_orders
  DROP CONSTRAINT social_telegram_orders_settlement,
  DROP COLUMN settled_output,
  DROP COLUMN settled_checkpoint,
  DROP COLUMN settled_event_index;
