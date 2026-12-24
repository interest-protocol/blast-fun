SET LOCAL lock_timeout = '3s';

-- A thesis keeps the coin's public price and market cap at the moment it was posted, for every author,
-- one who shares no position included: they are market data, not the author's. Null when neither was known.
--
-- `deleted`: its author took the words down. The row stays, so the result still counts on their record.
--
-- blast_web's INSERT is on the table (0217), and it still updates only the moderation columns: the text, the
-- stamp and the posting figures are written once.
ALTER TABLE social_coin_theses
  ADD COLUMN posted_price_usd numeric CHECK (posted_price_usd > 0),
  ADD COLUMN posted_market_cap_usd numeric CHECK (posted_market_cap_usd >= 0),
  DROP CONSTRAINT social_coin_theses_state_check,
  ADD CONSTRAINT social_coin_theses_state_check CHECK (state IN ('active', 'removed', 'deleted')),
  DROP CONSTRAINT social_coin_theses_check1,
  ADD CONSTRAINT social_coin_theses_ended CHECK ((state <> 'active') = (removed_at IS NOT NULL AND removed_by IS NOT NULL));

-- Theses that stored a position stored the price beside it.
UPDATE social_coin_theses SET
  posted_price_usd = price_usd,
  posted_market_cap_usd = round(price_usd * supply_atoms / 10::numeric ^ decimals, 2)
WHERE price_usd > 0;

-- Every coin's theses newest first, and one author's over every coin: the Home list, a profile and the
-- one-thesis-every-6-hours check.
CREATE INDEX social_coin_theses_new_idx ON social_coin_theses (created_at DESC, thesis_id) WHERE state = 'active';
CREATE INDEX social_coin_theses_author_new_idx ON social_coin_theses (author_account_id, created_at DESC);

-- One report per account per thesis, written once (as `social_why_reports`).
CREATE TABLE social_coin_thesis_reports (
  thesis_id uuid NOT NULL REFERENCES social_coin_theses (thesis_id),
  reporter_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  reason text CHECK (char_length(reason) BETWEEN 1 AND 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thesis_id, reporter_account_id)
);
REVOKE ALL ON social_coin_thesis_reports FROM PUBLIC;
GRANT SELECT, INSERT ON social_coin_thesis_reports TO blast_web;
