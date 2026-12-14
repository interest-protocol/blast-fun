SET LOCAL lock_timeout = '3s';

-- Short-lived API verification for paper reviews. The projection never
-- contains a provider wallet ID, signing credential or spending permission.
CREATE TABLE social_telegram_wallet_projection (
  grant_id UUID PRIMARY KEY REFERENCES social_telegram_links (grant_id) ON DELETE CASCADE,
  -- Each check starts with no usable address. A stale completion cannot
  -- publish into the next generation or renew the database-owned timestamp.
  generation UUID NOT NULL DEFAULT gen_random_uuid(),
  owner_hash BYTEA CHECK (octet_length(owner_hash) = 32),
  primary_address TEXT NOT NULL CHECK (primary_address ~ '^0x[0-9a-f]{64}$'),
  address TEXT CHECK (address ~ '^0x[0-9a-f]{64}$' AND address <> primary_address),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CHECK ((owner_hash IS NULL) = (address IS NULL))
);

REVOKE ALL ON TABLE social_telegram_wallet_projection FROM PUBLIC;
GRANT SELECT, DELETE, INSERT (grant_id, primary_address), UPDATE (owner_hash, address)
  ON TABLE social_telegram_wallet_projection TO blast_web;
