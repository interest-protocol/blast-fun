SET LOCAL lock_timeout = '3s';
CREATE TABLE social_history (
  account_id UUID NOT NULL REFERENCES social_accounts (account_id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('coins', 'wallets')),
  identity_key TEXT NOT NULL CHECK (length(identity_key) BETWEEN 1 AND 512),
  visit JSONB NOT NULL,
  visited_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id, identity_key)
);
REVOKE ALL ON social_history FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON social_history TO blast_web;
CREATE INDEX social_reactions_history_idx ON social_reactions (account_id, created_at DESC, entry_id) WHERE reaction = 'rocket';
