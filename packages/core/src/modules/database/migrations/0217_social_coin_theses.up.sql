SET LOCAL lock_timeout = '3s';

-- A trader's thesis on a listed coin with the position it was written from, frozen at posting
-- (`packages/server/src/modules/social/coin-theses/`). A new thesis is a new row. blast_web may
-- insert and may change only the moderation columns, never the text or the stamp.
--
-- created_at is kept to the millisecond so the list's (created_at_ms, thesis_id) cursor is exact.
-- wallets_digest: md5 of the author's sorted linked addresses at posting, as social_trader_pnl's.
-- The ledger columns are for a coin with a complete cost basis; this release writes
-- basis_complete = false and leaves them null.
CREATE TABLE social_coin_theses (
  thesis_id uuid PRIMARY KEY,
  coin_type text NOT NULL CHECK (coin_type ~ '^0x[0-9a-f]{64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+$'),
  author_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 280),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'removed')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),
  removed_at timestamptz,
  removed_by text,
  removal_reason text,
  eligibility text NOT NULL CHECK (eligibility IN ('holds', 'traded')),
  wallets_digest text NOT NULL,
  as_of_checkpoint bigint NOT NULL,
  as_of_ms bigint NOT NULL,
  balance_atoms numeric(78, 0) NOT NULL CHECK (balance_atoms >= 0),
  decimals smallint NOT NULL CHECK (decimals BETWEEN 0 AND 30),
  supply_atoms numeric(78, 0) CHECK (supply_atoms > 0),
  price_usd numeric CHECK (price_usd >= 0),
  basis_complete boolean NOT NULL,
  avg_entry_usd numeric,
  bought_usd numeric(38, 2),
  sold_usd numeric(38, 2),
  realized_usd numeric(38, 2),
  CHECK (basis_complete OR num_nonnulls(avg_entry_usd, bought_usd, sold_usd, realized_usd) = 0),
  CHECK ((state = 'removed') = (removed_at IS NOT NULL AND removed_by IS NOT NULL))
);
CREATE INDEX social_coin_theses_coin_idx ON social_coin_theses (coin_type, created_at DESC, thesis_id) WHERE state = 'active';
CREATE INDEX social_coin_theses_author_idx ON social_coin_theses (author_account_id, coin_type, created_at DESC);

REVOKE ALL ON social_coin_theses FROM PUBLIC;
GRANT SELECT, INSERT ON social_coin_theses TO blast_web;
GRANT UPDATE (state, removed_at, removed_by, removal_reason) ON social_coin_theses TO blast_web;
GRANT SELECT ON social_coin_theses TO blast_replica;
