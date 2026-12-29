-- Perps in the iPhone app, on Aftermath and Parchment (docs/social/iphone-app-server.md, "Orders"). An order for perps is
-- an order like every other; what is new is the account at the venue, the values behind a stop and the accepted terms.
SET LOCAL lock_timeout = '3s';

ALTER TABLE social_app_orders DROP CONSTRAINT social_app_orders_side_check;
ALTER TABLE social_app_orders ADD CONSTRAINT social_app_orders_side_check CHECK (side IN ('buy', 'sell', 'withdraw',
  'perp_open', 'perp_increase', 'perp_add_margin', 'perp_remove_margin', 'perp_close', 'perp_flip', 'perp_withdraw', 'perp_stop',
  'perp_leverage', 'perp_limit', 'perp_unwait'));

ALTER TABLE social_app_order_steps DROP CONSTRAINT social_app_order_steps_kind_check;
ALTER TABLE social_app_order_steps ADD CONSTRAINT social_app_order_steps_kind_check
  CHECK (kind IN ('move', 'buy', 'sell', 'send', 'perp_trade', 'perp_return', 'perp_take_back'));
-- A close, a stop and a cancelled order take nothing from the wallet.
ALTER TABLE social_app_order_steps DROP CONSTRAINT social_app_order_steps_pays;
ALTER TABLE social_app_order_steps ADD CONSTRAINT social_app_order_steps_pays CHECK (built IS NULL OR pay_atoms > 0 OR kind LIKE 'perp\_%');
-- What the venue said became of the step, where the chain's own amount doesn't say it all.
ALTER TABLE social_app_order_steps ADD COLUMN result jsonb CHECK (jsonb_typeof(result) = 'object');
GRANT UPDATE (result) ON social_app_order_steps TO blast_web;

-- An account at a venue that one of our transactions made, with the bytes and the signature: the phone proves with them
-- which account and key are the person's. They can't be read from Sui for long, so they stay for good.
CREATE TABLE social_app_perp_accounts (
  venue text NOT NULL CHECK (venue IN ('aftermath', 'parchment')),
  venue_account text NOT NULL CHECK (venue_account ~ '^0x[0-9a-f]{64}$'),
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  key_id text NOT NULL CHECK (key_id ~ '^0x[0-9a-f]{64}$'),
  number numeric(20, 0) CHECK (number >= 0),
  initial_shared_version numeric(20, 0) NOT NULL CHECK (initial_shared_version > 0),
  order_id uuid NOT NULL REFERENCES social_app_orders (order_id),
  transaction_id text NOT NULL CHECK (char_length(transaction_id) BETWEEN 8 AND 200),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 131072),
  signature bytea NOT NULL CHECK (octet_length(signature) BETWEEN 1 AND 4096),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (venue, venue_account)
);
CREATE INDEX social_app_perp_accounts_person_idx ON social_app_perp_accounts (account_id);

-- A stop on chain is only a hash. Without these values nobody can run it, show it or tell whose market it is in. They are
-- written with the order, before the phone can sign.
CREATE TABLE social_app_perp_stops (
  hash bytea PRIMARY KEY CHECK (octet_length(hash) = 32),
  order_id uuid NOT NULL REFERENCES social_app_orders (order_id),
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  ticket jsonb NOT NULL CHECK (jsonb_typeof(ticket) = 'object'),
  -- Null when the order's own transaction makes the account: social_app_perp_accounts has it once that ran.
  venue_account text CHECK (venue_account ~ '^0x[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_app_perp_stops_person_idx ON social_app_perp_stops (account_id);
CREATE INDEX social_app_perp_stops_new_idx ON social_app_perp_stops (created_at);

-- What the worker that runs the stops knows about each one that it has seen on Sui. Sui decides; this is for the screen.
CREATE TABLE social_app_perp_stop_runs (
  hash bytea PRIMARY KEY REFERENCES social_app_perp_stops (hash),
  ticket_id text NOT NULL CHECK (ticket_id ~ '^0x[0-9a-f]{64}$'),
  -- Which of its prices was reached and when. Both go back to null when the price turned before the stop could run.
  reached text CHECK (reached IN ('stop_loss', 'take_profit')),
  reached_at timestamptz,
  problem text CHECK (problem IN ('no_liquidity', 'venue_paused', 'refused', 'unknown')),
  -- Every transaction that was signed for it. A ticket can run only once, so at most one of them did.
  transaction_ids text[] NOT NULL DEFAULT '{}',
  ended text CHECK (ended IN ('ran', 'gone')),
  ended_at timestamptz,
  -- It ran, and whether an order book that was nearly empty left a part of the position open. Null until that was read.
  left_part boolean,
  seen_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((reached IS NULL) = (reached_at IS NULL)),
  CHECK ((ended IS NULL) = (ended_at IS NULL)),
  CHECK (left_part IS NULL OR ended = 'ran')
);
CREATE INDEX social_app_perp_stop_runs_left_idx ON social_app_perp_stop_runs (hash) WHERE left_part;

-- The last moment at which the worker had fresh prices and could pay, by the address that runs the stops.
CREATE TABLE social_app_perp_stop_service (
  executor text PRIMARY KEY CHECK (executor ~ '^0x[0-9a-f]{64}$'),
  watched_at timestamptz NOT NULL
);

-- The version of the perps terms a person accepted, and when.
CREATE TABLE social_app_perp_terms (
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  version text NOT NULL CHECK (char_length(version) BETWEEN 1 AND 32),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, version)
);

REVOKE ALL ON social_app_perp_accounts, social_app_perp_stops, social_app_perp_stop_runs, social_app_perp_stop_service, social_app_perp_terms FROM PUBLIC;
GRANT SELECT, INSERT ON social_app_perp_accounts, social_app_perp_stops, social_app_perp_terms TO blast_web;
GRANT SELECT ON social_app_perp_stop_runs, social_app_perp_stop_service TO blast_web;
GRANT SELECT ON social_app_perp_stops TO blast_watcher;
GRANT SELECT (venue, venue_account, order_id) ON social_app_perp_accounts TO blast_watcher;
-- Whether anybody signed the order that a stop belongs to.
GRANT SELECT (order_id, step, attempt, state, approved_at) ON social_app_order_steps TO blast_watcher;
GRANT SELECT, INSERT, UPDATE ON social_app_perp_stop_runs, social_app_perp_stop_service TO blast_watcher;

-- Blast pays the network fee of a perps transaction under rules of its own.
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name','perp'));
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name','perp')));
