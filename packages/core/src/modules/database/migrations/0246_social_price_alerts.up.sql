-- Price alerts: a level on a coin's chart, and when the price reached it.
--
-- Private rows: the web runtime alone reads and writes them, on the primary, and the replica role gets nothing. The API
-- process that watches them (`price-alerts/watch.ts`) uses that role too.
--
-- What was read of a coin's trades is kept once for the coin, in `social_price_alert_coins`, and not for each alert.
SET LOCAL lock_timeout = '3s';

-- Numbers the settings of alerts and the turns of coins, so none of either is ever taken for another.
CREATE SEQUENCE social_price_alert_numbers;

CREATE TABLE social_price_alerts (
  -- Made by the page, so a repeated request stores one alert.
  alert_id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  coin_type text NOT NULL CHECK (char_length(coin_type) BETWEEN 8 AND 512),
  unit text NOT NULL CHECK (unit IN ('market_cap_usd', 'price_usd', 'price_quote')),
  direction text NOT NULL CHECK (direction IN ('above', 'below')),
  level numeric NOT NULL CHECK (level > 0),
  -- The coins that the level is the worth of: 1 for a price, and for a market cap those there were when it was set.
  coin_count numeric NOT NULL CHECK (coin_count > 0),
  -- The coin that a level in the coin's own pair counts in. It says nothing once the coin trades in another.
  quote_type text CHECK (char_length(quote_type) BETWEEN 8 AND 512),
  -- When it was set or last moved. Only prices from then on count.
  armed_ms bigint NOT NULL,
  -- New each time it is set. Of two alerts on a coin the one that was set later has the higher one.
  set_no bigint NOT NULL DEFAULT nextval('social_price_alert_numbers'),
  reached_ms bigint,
  -- Some trades from before `reached_ms` were not read when it was reached, so that may have been earlier.
  trades_lost boolean NOT NULL DEFAULT false,
  seen_ms bigint,
  CHECK (unit = 'market_cap_usd' OR coin_count = 1),
  CHECK ((unit = 'price_quote') = (quote_type IS NOT NULL)),
  CHECK (reached_ms >= armed_ms),
  CHECK (seen_ms IS NULL OR reached_ms IS NOT NULL)
);
CREATE INDEX social_price_alerts_account_idx ON social_price_alerts (account_id);
-- The watch asks for the waiting alerts of one coin, and for those set since.
CREATE INDEX social_price_alerts_waiting_idx ON social_price_alerts (coin_type, set_no) WHERE reached_ms IS NULL;

-- The coins that alerts wait on. The watch takes a coin away some time after none does.
CREATE TABLE social_price_alert_coins (
  coin_type text PRIMARY KEY CHECK (char_length(coin_type) BETWEEN 8 AND 512),
  -- Every trade before this was held against the coin's alerts, but for the unread ones.
  read_ms bigint NOT NULL,
  -- The trades that were not read yet, or cannot be: `Unread` in `price-alerts/store.ts`. They are asked for again.
  unread jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(unread) = 'array'),
  -- New after every save, which counts only from the turn that it began from.
  turn_no bigint NOT NULL DEFAULT nextval('social_price_alert_numbers')
);

REVOKE ALL ON SEQUENCE social_price_alert_numbers FROM PUBLIC;
REVOKE ALL ON social_price_alerts, social_price_alert_coins FROM PUBLIC;
GRANT USAGE ON SEQUENCE social_price_alert_numbers TO blast_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON social_price_alerts, social_price_alert_coins TO blast_web;

-- A trigger of its own, so `social_erase_account` (0241) need not be replaced for each new table.
CREATE FUNCTION social_erase_price_alerts() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM social_price_alerts WHERE account_id = NEW.account_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION social_erase_price_alerts() FROM PUBLIC;
CREATE TRIGGER social_erase_price_alerts AFTER UPDATE OF erased_at ON social_account_deletions
  FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL)
  EXECUTE FUNCTION social_erase_price_alerts();
