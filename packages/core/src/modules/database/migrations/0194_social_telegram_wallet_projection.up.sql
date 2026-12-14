SET LOCAL lock_timeout = '3s';

-- Short-lived API verification for paper reviews. The projection never
-- contains a provider wallet ID, signing credential or spending permission.
CREATE TABLE social_telegram_wallet_projection (
  grant_id UUID PRIMARY KEY REFERENCES social_telegram_links (grant_id) ON DELETE CASCADE,
  owner_hash BYTEA NOT NULL CHECK (octet_length(owner_hash) = 32),
  primary_address TEXT NOT NULL CHECK (primary_address ~ '^0x[0-9a-f]{64}$'),
  address TEXT NOT NULL CHECK (address ~ '^0x[0-9a-f]{64}$' AND address <> primary_address),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);

REVOKE ALL ON TABLE social_telegram_wallet_projection FROM PUBLIC;
GRANT SELECT, DELETE, INSERT (grant_id, owner_hash, primary_address, address)
  ON TABLE social_telegram_wallet_projection TO blast_web;
