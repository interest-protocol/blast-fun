SET LOCAL lock_timeout = '3s';

-- Both subscriptions belong to this pairing only. Disconnecting stops them
-- even when the same person later pairs the same account with the same bot.
CREATE TABLE social_telegram_watchlist (
  grant_id UUID NOT NULL REFERENCES social_telegram_links (grant_id) ON DELETE CASCADE,
  launch_id TEXT NOT NULL CHECK (launch_id ~ '^0x[0-9a-f]{64}$'),
  symbol TEXT NOT NULL CHECK (symbol ~ '^[_A-Za-z][_A-Za-z0-9]{0,127}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (grant_id, launch_id)
);

-- DCA ticks are reminders to review a quote. They confer no signing rights.
CREATE TABLE social_telegram_routines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id UUID NOT NULL REFERENCES social_telegram_links (grant_id) ON DELETE CASCADE,
  launch_id TEXT NOT NULL CHECK (launch_id ~ '^0x[0-9a-f]{64}$'),
  symbol TEXT NOT NULL CHECK (symbol ~ '^[_A-Za-z][_A-Za-z0-9]{0,127}$'),
  kind TEXT NOT NULL CHECK (kind IN ('dca', 'price')),
  amount TEXT CHECK (amount ~ '^(0|[1-9][0-9]{0,10})([.][0-9]{1,9})?$'
    AND amount::numeric > 0 AND amount::numeric <= 18446744073.709551615),
  interval_minutes INTEGER CHECK (interval_minutes BETWEEN 5 AND 43200),
  direction TEXT CHECK (direction IN ('above','below')),
  price TEXT CHECK (price ~ '^(0|[1-9][0-9]{0,19})([.][0-9]{1,30})?$' AND price::numeric > 0),
  draft_expires_at TIMESTAMPTZ DEFAULT statement_timestamp() + interval '5 minutes',
  next_at TIMESTAMPTZ,
  CHECK ((draft_expires_at IS NULL) <> (next_at IS NULL)),
  CHECK (
    (kind = 'dca' AND amount IS NOT NULL AND interval_minutes IS NOT NULL AND direction IS NULL AND price IS NULL)
    OR (kind = 'price' AND amount IS NULL AND interval_minutes IS NULL AND direction IS NOT NULL AND price IS NOT NULL)
  )
);
CREATE INDEX social_telegram_routines_grant ON social_telegram_routines (grant_id);
CREATE INDEX social_telegram_routines_due ON social_telegram_routines (next_at, id) WHERE next_at IS NOT NULL;

REVOKE ALL ON TABLE social_telegram_watchlist, social_telegram_routines FROM PUBLIC;
GRANT SELECT, DELETE, INSERT (grant_id, launch_id, symbol) ON TABLE social_telegram_watchlist TO blast_web;
GRANT SELECT, DELETE, INSERT (grant_id, launch_id, symbol, kind, amount, interval_minutes, direction, price),
  UPDATE (draft_expires_at, next_at) ON TABLE social_telegram_routines TO blast_web;
