-- What each account made or lost on every coin it sold and holds, from the same calculation as its live figure.
-- NULL until the account is priced again, within one pass of the refresher.
SET LOCAL lock_timeout = '3s';
ALTER TABLE social_trader_pnl ADD COLUMN live_results jsonb;
