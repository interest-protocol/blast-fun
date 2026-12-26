SET LOCAL lock_timeout = '3s';

-- Only newly settled outcomes can request a private notification. Existing
-- receipts remain available on demand and never become a backlog of pushes.
ALTER TABLE social_telegram_orders
  ADD COLUMN receipt_pending_since TIMESTAMPTZ,
  ADD CONSTRAINT social_telegram_orders_receipt_pending CHECK (
    receipt_pending_since IS NULL OR (
      mode = 'live' AND digest IS NOT NULL AND settled_checkpoint IS NOT NULL
      AND status IN ('confirmed', 'failed')
    )
  ) NOT VALID;

CREATE INDEX social_telegram_orders_receipt_queue
  ON social_telegram_orders (bot_id, receipt_pending_since, id)
  WHERE receipt_pending_since IS NOT NULL;
GRANT UPDATE (receipt_pending_since) ON TABLE social_telegram_orders TO blast_web;
