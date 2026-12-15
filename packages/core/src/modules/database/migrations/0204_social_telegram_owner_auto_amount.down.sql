SET LOCAL lock_timeout = '3s';

-- Apply the original restriction to new rows. Historical 0.01 SUI reviews
-- and all one-use submission receipts must remain in the append-only ledger.
ALTER TABLE social_telegram_owner_buy
  DROP CONSTRAINT social_telegram_owner_buy_amount_scope,
  ADD CONSTRAINT social_telegram_owner_buy_review CHECK (intent IS NULL OR (
    jsonb_typeof(intent) = 'object'
    AND intent @> jsonb_build_object('id', id::text, 'walletAddress', wallet_address,
      'approved', true, 'amount', '0.001', 'slippageBps', 50)
  )) NOT VALID;
