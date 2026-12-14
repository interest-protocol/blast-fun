SET LOCAL lock_timeout = '3s';

-- A new verification replaces the projection even at the same address.
-- Keep historical orders independent of that short-lived row. A legacy null
-- generation can never match a projection or authorize a new paper action.
ALTER TABLE social_telegram_orders
  ADD COLUMN paper_wallet_generation UUID,
  ADD CONSTRAINT social_telegram_orders_paper_generation
    CHECK (paper_wallet_generation IS NULL OR mode = 'paper') NOT VALID;
GRANT INSERT (paper_wallet_generation) ON TABLE social_telegram_orders TO blast_web;
