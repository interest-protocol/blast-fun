-- The coin chart's settings, named layouts and drawings, kept on the account so they are the same on every device
-- (Jose, 2026-12-30). Private rows: the web runtime alone reads and writes them, on the primary.
-- The page owns what a setting or a drawing means; here they are bounded and stored as sent.
SET LOCAL lock_timeout = '3s';

CREATE TABLE social_chart_layouts (
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  -- Made by the page, so a repeated save makes one layout.
  layout_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, layout_id)
);

CREATE TABLE social_chart_setups (
  account_id uuid PRIMARY KEY REFERENCES social_accounts (account_id),
  -- The chart's settings while no named layout is on.
  settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings) = 'object'),
  -- The named layout that is on.
  layout_id uuid,
  FOREIGN KEY (account_id, layout_id) REFERENCES social_chart_layouts (account_id, layout_id) ON DELETE SET NULL (layout_id)
);

CREATE TABLE social_chart_drawings (
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  coin_key text NOT NULL CHECK (char_length(coin_key) BETWEEN 1 AND 512),
  drawing_id text NOT NULL CHECK (char_length(drawing_id) BETWEEN 1 AND 64),
  -- The order they were drawn in.
  drawn bigint GENERATED ALWAYS AS IDENTITY,
  drawing jsonb NOT NULL CHECK (jsonb_typeof(drawing) = 'object'),
  -- Counted against the limits of the coin and the account.
  bytes integer GENERATED ALWAYS AS (octet_length(drawing::text)) STORED,
  PRIMARY KEY (account_id, coin_key, drawing_id)
);

-- The last write taken from each open page, so a late copy of an earlier one changes nothing.
CREATE TABLE social_chart_writers (
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  writer_id uuid NOT NULL,
  sequence bigint NOT NULL CHECK (sequence > 0),
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, writer_id)
);

REVOKE ALL ON social_chart_layouts, social_chart_setups, social_chart_drawings, social_chart_writers FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON social_chart_layouts, social_chart_drawings, social_chart_writers TO blast_web;
GRANT SELECT, INSERT, UPDATE ON social_chart_setups TO blast_web;

-- An erased account keeps none of it. A trigger rather than another copy of `social_erase_account` (0241): it runs inside
-- that function, as its owner, so it succeeds or fails with the erasure.
CREATE FUNCTION social_erase_chart_setup() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM social_chart_drawings WHERE account_id = NEW.account_id;
  DELETE FROM social_chart_setups WHERE account_id = NEW.account_id;
  DELETE FROM social_chart_layouts WHERE account_id = NEW.account_id;
  DELETE FROM social_chart_writers WHERE account_id = NEW.account_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION social_erase_chart_setup() FROM PUBLIC;
CREATE TRIGGER social_erase_chart_setup AFTER UPDATE OF erased_at ON social_account_deletions
  FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL) EXECUTE FUNCTION social_erase_chart_setup();
