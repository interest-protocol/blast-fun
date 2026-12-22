-- The last complete live-market snapshot is independent of the legacy figure.
-- NULL until priced. Never seed this from a figure that may include test trades.
SET LOCAL lock_timeout = '3s';
ALTER TABLE social_trader_pnl ADD COLUMN live_markets jsonb, ADD COLUMN live_holdings jsonb;
