SET LOCAL lock_timeout = '3s';
ALTER TABLE social_trader_pnl DROP COLUMN live_markets, DROP COLUMN live_holdings;
