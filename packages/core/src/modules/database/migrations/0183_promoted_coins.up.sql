-- Promoted coins (paid visibility, Jose 2026-12-11): someone pays SUI and a coin
-- holds one of Trending's paid spots (2 to 5; spot 1 is never for sale) for a day.
--
-- One row per order. `held` is the 120-second hold while the buyer signs the
-- payment the server built; `paid` is a settled payment, live from `started_at`
-- until `ends_at`; `ended` is a day that ran out; `pulled` is an operator taking
-- it down; `credited` records that the unused time was credited by hand. The
-- digest is the payment the server registered before executing, so a settled row
-- always names the transaction it was paid by, and no two rows can name the same
-- one. `amount_mist` is what was asked, `sui_usd` and `price_version` what it was
-- worth and which price list asked it, so the day's income can be counted later.
CREATE TABLE mission_control_promoted_coin (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  launch_id TEXT NOT NULL CHECK (launch_id ~ '^0x[0-9a-f]{64}$'),
  buyer_address TEXT NOT NULL CHECK (buyer_address ~ '^0x[0-9a-f]{64}$'),
  amount_mist BIGINT NOT NULL CHECK (amount_mist > 0),
  sui_usd NUMERIC(18, 6) CHECK (sui_usd > 0),
  price_version TEXT NOT NULL CHECK (length(price_version) BETWEEN 1 AND 32),
  state TEXT NOT NULL DEFAULT 'held'
    CHECK (state IN ('held', 'paid', 'ended', 'pulled', 'credited', 'expired')),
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
  CHECK (ends_at IS NULL OR ends_at > started_at),
  CHECK ((state = 'pulled') = (pulled_reason IS NOT NULL))
);

-- One coin cannot hold two spots, and cannot be bought again while it has one.
CREATE UNIQUE INDEX mission_control_promoted_coin_live
  ON mission_control_promoted_coin (launch_id)
  WHERE state IN ('held', 'paid');

-- The live read: the paid days covering now, earliest payer first (that is the
-- order the spots are given out in).
CREATE INDEX mission_control_promoted_coin_window
  ON mission_control_promoted_coin (started_at)
  WHERE state = 'paid';

-- One buyer's open holds, for the per-account cap.
CREATE INDEX mission_control_promoted_coin_holds
  ON mission_control_promoted_coin (buyer_address, holds_until)
  WHERE state = 'held';

REVOKE ALL ON TABLE mission_control_promoted_coin FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE mission_control_promoted_coin TO blast_web;
GRANT SELECT ON TABLE mission_control_promoted_coin TO blast_replica;

-- The server builds the payment through the gas pool, so the reservation table
-- has to know the intent that carries it.
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote'));
-- A promotion names no presale, like every other server-built intent.
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote')));
