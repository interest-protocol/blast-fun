-- Replayable from blast_pnl_activity. Integer USD units retain the ledger's 18 decimal places.
CREATE TABLE social_smart_positions (
  actor text NOT NULL,
  coin_type text NOT NULL,
  first_ms bigint NOT NULL,
  last_checkpoint bigint NOT NULL,
  expected numeric NOT NULL,
  reconciled boolean NOT NULL,
  tracked numeric NOT NULL CHECK (tracked >= 0),
  basis numeric NOT NULL CHECK (basis >= 0),
  unknown boolean NOT NULL,
  realised numeric,
  committed numeric NOT NULL,
  paid numeric NOT NULL,
  unpriced boolean NOT NULL,
  buys integer NOT NULL,
  sells integer NOT NULL,
  wins integer NOT NULL,
  losses integer NOT NULL,
  PRIMARY KEY (actor, coin_type)
);

CREATE TABLE social_smart_trades (
  activity_id text PRIMARY KEY,
  chain_position bigint[] NOT NULL,
  actor text NOT NULL,
  coin_type text NOT NULL,
  timestamp_ms bigint NOT NULL,
  digest text NOT NULL,
  venue text NOT NULL,
  side text NOT NULL CHECK (side IN ('buy','sell')),
  coin_amount numeric NOT NULL,
  quote_type text NOT NULL,
  quote_amount numeric NOT NULL,
  usd_value numeric,
  cost numeric,
  profit numeric
);
CREATE INDEX social_smart_chart ON social_smart_trades (coin_type, timestamp_ms DESC, chain_position DESC);
CREATE INDEX social_smart_sales ON social_smart_trades (actor, timestamp_ms DESC, chain_position DESC) WHERE profit IS NOT NULL;

-- Only the smart money cursor is readable on a replica.
CREATE VIEW social_smart_progress AS
  SELECT value FROM social_worker_state WHERE name = 'smart-money';
REVOKE ALL ON social_smart_positions, social_smart_trades, social_smart_progress FROM PUBLIC;
GRANT SELECT ON social_smart_positions, social_smart_trades, social_smart_progress TO blast_web, blast_replica;
GRANT SELECT, INSERT, UPDATE ON social_smart_positions TO blast_watcher;
GRANT SELECT, INSERT ON social_smart_trades TO blast_watcher;
