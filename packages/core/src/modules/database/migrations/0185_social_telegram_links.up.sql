SET LOCAL lock_timeout = '3s';

-- One private, read-only Sui link per bot and account. A pending challenge
-- occupies the same slot as an active grant. Activation disables the
-- challenge. Keep its hash only to revoke the matching grant when a
-- simultaneous web cancellation arrives after the owner's confirmation.
-- The bot chat ID is the verified numeric Telegram user ID in private chat.
CREATE TABLE social_telegram_links (
  bot_id TEXT NOT NULL CHECK (bot_id ~ '^[1-9][0-9]{0,15}$'),
  account_id UUID NOT NULL REFERENCES social_accounts (account_id) ON DELETE CASCADE,
  address TEXT NOT NULL CHECK (address ~ '^0x[0-9a-f]{64}$'),
  challenge_hash TEXT NOT NULL CHECK (challenge_hash ~ '^[a-f0-9]{64}$'),
  code_hash TEXT CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  expires_at TIMESTAMPTZ,
  telegram_id TEXT CHECK (telegram_id ~ '^[1-9][0-9]{0,15}$'),
  grant_id UUID UNIQUE,
  linked_at TIMESTAMPTZ,
  PRIMARY KEY (bot_id, account_id),
  UNIQUE (bot_id, challenge_hash),
  CONSTRAINT social_telegram_sender UNIQUE (bot_id, telegram_id),
  CHECK (
    (expires_at IS NOT NULL AND grant_id IS NULL AND linked_at IS NULL
      AND (telegram_id IS NULL) = (code_hash IS NULL))
    OR
    (expires_at IS NULL AND code_hash IS NULL AND telegram_id IS NOT NULL AND grant_id IS NOT NULL AND linked_at IS NOT NULL)
  )
);
CREATE INDEX social_telegram_pending_expiry ON social_telegram_links (bot_id, expires_at) WHERE expires_at IS NOT NULL;

-- Only the idempotency key and receipt time survive a retry or disconnect.
CREATE TABLE social_telegram_updates (
  bot_id TEXT NOT NULL CHECK (bot_id ~ '^[1-9][0-9]{0,15}$'),
  update_id BIGINT NOT NULL CHECK (update_id >= 0),
  received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (bot_id, update_id)
);
CREATE INDEX social_telegram_receipt_expiry ON social_telegram_updates (bot_id, received_at);

REVOKE ALL ON TABLE social_telegram_links, social_telegram_updates FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE social_telegram_links TO blast_web;
GRANT SELECT, INSERT, DELETE ON TABLE social_telegram_updates TO blast_web;
