SET LOCAL lock_timeout = '3s';

-- The PnL leaderboard is all-time and lists every account (Jose, 2026-12-18): "Never drop someone."
--
-- Each live account's last complete all-time PnL (realized plus unrealized across its linked
-- wallets, the profile's `lifetimePnl`), kept until a newer complete figure replaces it. The
-- leaderboard ranks these rows instead of pricing ledgers per request, so a figure that cannot be
-- computed right now (a wallet still syncing, a stale price) leaves the account at its last known
-- figure, shown with the time it was computed, instead of dropping it from the board.
--
-- One API process at a time (a Redis lease) refreshes rows (`trader-pnl.ts`); interim until
-- blast-infra publishes the all-time ranking itself, then this table is dropped.
--
-- state:
--   ranked      pnl_usd holds the last complete figure (computed at computed_ms)
--   pending     the account has Blast history but no complete figure has been computed yet
--   no_history  its wallets hold no Blast launch history (not listed)
CREATE TABLE social_trader_pnl (
  account_id uuid PRIMARY KEY REFERENCES social_accounts (account_id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('ranked', 'pending', 'no_history')),
  pnl_usd numeric(38, 2),
  value_usd numeric(38, 2),
  holdings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(holdings) = 'array'),
  holdings_total integer NOT NULL DEFAULT 0 CHECK (holdings_total >= 0),
  -- The wallets the figure was computed over (sorted addresses, md5): a link or unlink makes the row stale.
  wallets_digest text NOT NULL,
  computed_ms bigint,
  attempted_ms bigint NOT NULL,
  CHECK ((state = 'ranked') = (pnl_usd IS NOT NULL AND computed_ms IS NOT NULL))
);
CREATE INDEX social_trader_pnl_rank ON social_trader_pnl (pnl_usd DESC, account_id) WHERE state = 'ranked';

REVOKE ALL ON social_trader_pnl FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON social_trader_pnl TO blast_web;
GRANT SELECT ON social_trader_pnl TO blast_replica;
