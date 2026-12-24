SET LOCAL lock_timeout = '3s';

-- Append only. Unlinking or changing bots must never reset a submitted buy.
-- No signatures, provider credentials or transaction bytes are stored here.
CREATE TABLE IF NOT EXISTS social_telegram_owner_buy (
  account_id UUID NOT NULL REFERENCES social_accounts (account_id),
  id UUID NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('requested', 'prepared', 'submitted')),
  bot_id TEXT NOT NULL CHECK (bot_id ~ '^[1-9][0-9]{0,15}$'),
  grant_id UUID NOT NULL,
  update_id BIGINT CHECK (update_id BETWEEN 0 AND 9007199254740991),
  owner_hash BYTEA NOT NULL CHECK (octet_length(owner_hash) = 32),
  target_hash BYTEA NOT NULL CHECK (octet_length(target_hash) = 32),
  wallet_address TEXT NOT NULL CHECK (wallet_address ~ '^0x[0-9a-f]{64}$'),
  intent JSONB,
  digest TEXT CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (id, phase),
  UNIQUE (bot_id, update_id),
  CHECK ((phase = 'requested') = (update_id IS NOT NULL)),
  CHECK ((phase = 'requested') = (digest IS NULL)),
  CHECK ((phase = 'prepared') = (intent IS NOT NULL)),
  CHECK (intent IS NULL OR (
    jsonb_typeof(intent) = 'object'
    AND intent @> jsonb_build_object('id', id::text, 'walletAddress', wallet_address,
      'approved', true, 'amount', '0.001', 'slippageBps', 50)
  ))
);

CREATE UNIQUE INDEX IF NOT EXISTS social_telegram_owner_buy_once
  ON social_telegram_owner_buy (account_id) WHERE phase = 'submitted';
-- Rebuilding after an expiry can yield identical transaction bytes. A
-- signature for one review must never become valid for another review.
CREATE UNIQUE INDEX IF NOT EXISTS social_telegram_owner_buy_review_digest
  ON social_telegram_owner_buy (digest) WHERE phase = 'prepared';
CREATE INDEX IF NOT EXISTS social_telegram_owner_buy_pending
  ON social_telegram_owner_buy (grant_id, update_id DESC) WHERE phase = 'requested';

REVOKE ALL ON TABLE social_telegram_owner_buy FROM PUBLIC;
GRANT SELECT, INSERT (account_id, id, phase, bot_id, grant_id, update_id, owner_hash, target_hash, wallet_address, intent, digest)
  ON TABLE social_telegram_owner_buy TO blast_web;
