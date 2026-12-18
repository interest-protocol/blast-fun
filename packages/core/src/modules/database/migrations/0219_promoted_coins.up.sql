-- Promoted coins (paid visibility, Jose 2026-12-11): someone pays SUI and a coin
-- holds one of Trending's paid spots (2 to 5; spot 1 is never for sale) for a day.
--
-- One row per order, and the row's `id` is also the gas pool's reservation id, so
-- the order is bound to the transaction that pays for it before the money moves.
-- `held` is the hold while the buyer signs the payment the server built; `paid` is
-- a settled payment, live from `started_at` until `ends_at`; `ended` is a day that
-- ran out; `pulled` is an operator taking it down, with the reason; `expired` is a
-- hold nobody paid. The digest names the payment, and no two rows can name the
-- same one. `amount_mist` is what was asked and `price_version` which price list
-- asked it, so a later price change never rewrites what an old order cost.
--
-- `coin_key` is the key Home ranks by: a launch id for a Blast launch, a coin type
-- for anything else. Never a symbol: one coin is one key.
CREATE TABLE IF NOT EXISTS mission_control_promoted_coin (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coin_key TEXT NOT NULL CHECK (
    length(coin_key) BETWEEN 3 AND 512
    AND (coin_key ~ '^0x[0-9a-f]{64}$' OR coin_key ~ '^0x[0-9a-f]{1,64}::')
  ),
  buyer_address TEXT NOT NULL CHECK (buyer_address ~ '^0x[0-9a-f]{64}$'),
  amount_mist BIGINT NOT NULL CHECK (amount_mist > 0),
  price_version TEXT NOT NULL CHECK (length(price_version) BETWEEN 1 AND 32),
  -- How long the day lasts, written when the order is made. The setting can
  -- change between the offer and the payment, and a buyer gets the day they
  -- were sold, not the one configured when they happened to settle.
  hours SMALLINT NOT NULL CHECK (hours BETWEEN 1 AND 168),
  state TEXT NOT NULL DEFAULT 'held'
    CHECK (state IN ('held', 'paid', 'ended', 'pulled', 'expired')),
  digest TEXT UNIQUE CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  -- The hold's deadline while `held`; it is cleared when the payment settles.
  holds_until TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  pulled_reason TEXT CHECK (length(pulled_reason) BETWEEN 1 AND 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A hold has a deadline and no spot; anything settled has a paid-for day and the
  -- digest that paid for it.
  CHECK ((state = 'held') = (holds_until IS NOT NULL)),
  CHECK (
    (state IN ('held', 'expired'))
    = (digest IS NULL AND started_at IS NULL AND ends_at IS NULL)
  ),
  -- And the other way round, so a settled row cannot be missing one of them:
  -- the pair above would let a paid row keep its day with no digest to prove
  -- it was paid for.
  CHECK (
    (state IN ('paid', 'ended', 'pulled'))
    = (digest IS NOT NULL AND started_at IS NOT NULL AND ends_at IS NOT NULL)
  ),
  CHECK (ends_at IS NULL OR ends_at > started_at),
  CHECK ((state = 'pulled') = (pulled_reason IS NOT NULL))
);

-- One coin cannot hold two spots, and cannot be bought again while it has one.
CREATE UNIQUE INDEX IF NOT EXISTS mission_control_promoted_coin_live
  ON mission_control_promoted_coin (coin_key)
  WHERE state IN ('held', 'paid');

-- The live read: the paid days covering now, earliest payer first (that is the
-- order the spots are given out in).
CREATE INDEX IF NOT EXISTS mission_control_promoted_coin_window
  ON mission_control_promoted_coin (started_at)
  WHERE state = 'paid';

-- One buyer's open holds, for the per-account cap.
-- A buyer's own list, and the count of holds they walked away from.
CREATE INDEX IF NOT EXISTS mission_control_promoted_coin_buyer
  ON mission_control_promoted_coin (buyer_address, created_at DESC);

REVOKE ALL ON TABLE mission_control_promoted_coin FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE mission_control_promoted_coin TO blast_web;
GRANT SELECT ON TABLE mission_control_promoted_coin TO blast_replica;

-- The server builds the payment through the gas pool, so the reservation table
-- has to know the intent that carries it.
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT IF EXISTS presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote'));
-- A promotion names no presale, like every other server-built intent.
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT IF EXISTS presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote')));

-- Production took the Mayan bridge-out change as main's 0174_mayan_bridge_out;
-- dev carries the same change, re-runnable, as 0175_mayan_bridge_out. Without
-- this row the dev-to-main release would run 0175 on production after this
-- file, and its reservation constraints (which end at `bridge_out`) would fail
-- against the `promote` and `coin_name` rows sold by then, stopping the deploy.
-- Recording 0175 as applied, with dev's checksum, where 0174 is applied makes
-- the release skip it; the schema it describes is already there. A database
-- without 0174 (any dev database) runs 0175 itself and is untouched here.
INSERT INTO mission_control_schema_migrations (name, checksum)
SELECT '0175_mayan_bridge_out', 'a6448c48fedf0dc213d6eb7b3f2ad1c667d5aa9f3dd4f3001fcdf2872f497129'
WHERE EXISTS (SELECT 1 FROM mission_control_schema_migrations WHERE name = '0174_mayan_bridge_out')
ON CONFLICT (name) DO NOTHING;
