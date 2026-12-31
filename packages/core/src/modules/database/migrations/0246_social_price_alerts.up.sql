-- Price alerts: a level on a coin's chart, and when the price reached it.
--
-- Private rows: the web runtime alone reads and writes them, on the primary, and the replica role gets nothing. The API
-- process that watches them (`price-alerts/watch.ts`) uses that role too.
SET LOCAL lock_timeout = '3s';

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
  -- When it was set or last moved. Only prices from then on count.
  armed_ms bigint NOT NULL,
  -- Every trade before this is judged.
  checked_ms bigint NOT NULL,
  reached_ms bigint,
  -- Some trades it needed were archived before they were judged, so it may have been reached earlier than it knows.
  trades_lost boolean NOT NULL DEFAULT false,
  seen_ms bigint,
  CHECK (unit = 'market_cap_usd' OR coin_count = 1),
  CHECK (checked_ms >= armed_ms),
  CHECK (reached_ms >= armed_ms),
  CHECK (seen_ms IS NULL OR reached_ms IS NOT NULL)
);
CREATE INDEX social_price_alerts_account_idx ON social_price_alerts (account_id);
-- The watch asks for the coins that alerts wait on, and for the alerts of one coin, in pages.
CREATE INDEX social_price_alerts_waiting_idx ON social_price_alerts (coin_type, alert_id) WHERE reached_ms IS NULL;

REVOKE ALL ON social_price_alerts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON social_price_alerts TO blast_web;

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
