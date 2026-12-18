-- Coin names (Jose 2026-12-18): someone pays USDC and a coin's page lives at
-- `blast.fun/coin/<name>` for a year. First paid wins; one name per coin and one
-- coin per name.
--
-- The money works like a promoted coin's (0219): one row per order, and the
-- row's `id` is also the gas pool's reservation id, so the order is bound to the
-- transaction that pays for it before the money moves. `held` is the hold while
-- the buyer signs; `paid` is a settled payment, live from `started_at` until
-- `ends_at`; `ended` is a year that ran out; `revoked` is an operator taking it
-- down, with the reason; `expired` is a hold nobody paid. The digest names the
-- payment, and no two rows can name the same one. An operator can also grant a
-- name without payment from the admin website: that row is `paid` from the
-- start, has no digest and no price, and `assigned_by` says who and why.
--
-- `name` is stored as routed: lowercase letters and digits. The rules about
-- what a name may be (it starts with the coin's ticker, nothing reserved or
-- dirty) live in `contracts/coin-names.ts`; this table only keeps the shape.
CREATE TABLE IF NOT EXISTS mission_control_coin_name (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (name ~ '^[a-z0-9]{1,20}$' AND name !~ '^0x'),
  coin_key TEXT NOT NULL CHECK (
    length(coin_key) BETWEEN 3 AND 512
    AND (coin_key ~ '^0x[0-9a-f]{64}$' OR coin_key ~ '^0x[0-9a-f]{1,64}::')
  ),
  buyer_address TEXT NOT NULL CHECK (buyer_address ~ '^0x[0-9a-f]{64}$'),
  -- USDC base units (6 decimals) and the price list that asked them.
  amount_units BIGINT NOT NULL CHECK (amount_units >= 0),
  price_version TEXT NOT NULL CHECK (length(price_version) BETWEEN 1 AND 32),
  -- How long the name lasts, written when the order is made.
  days SMALLINT NOT NULL CHECK (days BETWEEN 1 AND 3660),
  state TEXT NOT NULL DEFAULT 'held'
    CHECK (state IN ('held', 'paid', 'ended', 'revoked', 'expired')),
  digest TEXT UNIQUE CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  holds_until TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  revoked_reason TEXT CHECK (length(revoked_reason) BETWEEN 1 AND 200),
  -- Set only on an operator's free grant: who granted it and why.
  assigned_by TEXT CHECK (length(assigned_by) BETWEEN 1 AND 200),
  -- A hold the server gave up because the payment could not be built (too
  -- little USDC, the gas pool refused). Not a walked-away hold, so it never
  -- counts against the buyer or the coin.
  released BOOLEAN NOT NULL DEFAULT false,
  -- An operator refunded a payment that lost its name (it confirmed after
  -- someone else took the name or the coin): the order is closed, so neither
  -- the sweep nor the buyer can turn it into a name later.
  refunded_at TIMESTAMPTZ,
  refund_note TEXT CHECK (length(refund_note) BETWEEN 1 AND 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((state = 'held') = (holds_until IS NOT NULL)),
  CHECK (
    (state IN ('held', 'expired'))
    = (digest IS NULL AND started_at IS NULL AND ends_at IS NULL)
  ),
  CHECK (
    (state IN ('paid', 'ended', 'revoked'))
    = ((digest IS NOT NULL OR assigned_by IS NOT NULL) AND started_at IS NOT NULL AND ends_at IS NOT NULL)
  ),
  -- A grant is free, never held and never names a payment; a sale always costs something.
  CHECK ((assigned_by IS NOT NULL) = (amount_units = 0)),
  CHECK (assigned_by IS NULL OR (digest IS NULL AND state IN ('paid', 'ended', 'revoked'))),
  CHECK (ends_at IS NULL OR ends_at > started_at),
  CHECK ((state = 'revoked') = (revoked_reason IS NOT NULL)),
  CHECK (NOT released OR state = 'expired'),
  CHECK ((refunded_at IS NULL) = (refund_note IS NULL)),
  CHECK (refunded_at IS NULL OR (state = 'expired' AND NOT released))
);

-- One live name per coin, and one live coin per name.
CREATE UNIQUE INDEX IF NOT EXISTS mission_control_coin_name_live_name
  ON mission_control_coin_name (name)
  WHERE state IN ('held', 'paid');
CREATE UNIQUE INDEX IF NOT EXISTS mission_control_coin_name_live_coin
  ON mission_control_coin_name (coin_key)
  WHERE state IN ('held', 'paid');

-- A buyer's own list, and the count of holds they walked away from.
CREATE INDEX IF NOT EXISTS mission_control_coin_name_buyer
  ON mission_control_coin_name (buyer_address, created_at DESC);
-- Walked-away holds on one coin, so nobody can keep a rival coin unnameable.
CREATE INDEX IF NOT EXISTS mission_control_coin_name_coin_lapsed
  ON mission_control_coin_name (coin_key, updated_at DESC)
  WHERE state = 'expired' AND NOT released;
-- What every claim's sweep looks for: holds and years that ran out, and unsettled paid orders.
CREATE INDEX IF NOT EXISTS mission_control_coin_name_holds_due
  ON mission_control_coin_name (holds_until) WHERE state = 'held';
CREATE INDEX IF NOT EXISTS mission_control_coin_name_years_due
  ON mission_control_coin_name (ends_at) WHERE state = 'paid';
CREATE INDEX IF NOT EXISTS mission_control_coin_name_unsettled
  ON mission_control_coin_name (created_at) WHERE state IN ('held', 'expired');

REVOKE ALL ON TABLE mission_control_coin_name FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE mission_control_coin_name TO blast_web;
GRANT SELECT ON TABLE mission_control_coin_name TO blast_replica;

-- The server builds the payment through the gas pool.
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT IF EXISTS presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name'));
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT IF EXISTS presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name')));
