-- Direct messages: one person sends another a coin with a short note.
--
-- Private rows: the web runtime alone reads and writes them, on the primary, and the replica role gets nothing.
-- Whether a message is in the inbox or among the requests is decided when it is read (the reader follows,
-- accepted or once messaged the sender).
SET LOCAL lock_timeout = '3s';

CREATE TABLE social_coin_messages (
  -- Made by the app, so a repeated send stores one message.
  message_id uuid PRIMARY KEY,
  sender_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  recipient_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  -- A presale id or a coin type, the key the Watchlist saves.
  coin_key text NOT NULL CHECK (char_length(coin_key) BETWEEN 8 AND 512),
  note text CHECK (char_length(note) BETWEEN 1 AND 280),
  -- The coin's market cap when it was sent, as the server read it; null when unknown.
  sent_market_cap_usd numeric CHECK (sent_market_cap_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  -- The recipient accepted this sender's messages: their later ones go to the inbox too.
  accepted_at timestamptz,
  -- The recipient removed it, or had blocked the sender when it was sent. The row stays: it still counts against a
  -- stranger's one message.
  dismissed_at timestamptz,
  CHECK (sender_account_id <> recipient_account_id)
);
CREATE INDEX social_coin_messages_recipient_idx
  ON social_coin_messages (recipient_account_id, created_at DESC, message_id DESC) WHERE dismissed_at IS NULL;
CREATE INDEX social_coin_messages_pair_idx ON social_coin_messages (sender_account_id, recipient_account_id);
CREATE INDEX social_coin_messages_unread_idx
  ON social_coin_messages (recipient_account_id, created_at DESC) WHERE read_at IS NULL AND dismissed_at IS NULL;
CREATE INDEX social_coin_messages_sender_idx ON social_coin_messages (sender_account_id, created_at);

CREATE TABLE social_account_blocks (
  blocker_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  blocked_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_account_id, blocked_account_id),
  CHECK (blocker_account_id <> blocked_account_id)
);

-- One report per account about a person, and one about each of their messages, written once (as `social_why_reports`).
CREATE TABLE social_account_reports (
  reporter_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  reported_account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  -- Null: the person. A message's words never change, so the row is the evidence.
  message_id uuid REFERENCES social_coin_messages (message_id),
  reason text CHECK (char_length(reason) BETWEEN 1 AND 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (reporter_account_id, reported_account_id, message_id),
  CHECK (reporter_account_id <> reported_account_id)
);
CREATE INDEX social_account_reports_reported_idx ON social_account_reports (reported_account_id, created_at DESC);

REVOKE ALL ON social_coin_messages, social_account_blocks, social_account_reports FROM PUBLIC;
GRANT SELECT, INSERT ON social_coin_messages TO blast_web;
GRANT UPDATE (read_at, accepted_at, dismissed_at) ON social_coin_messages TO blast_web;
GRANT SELECT, INSERT, DELETE ON social_account_blocks TO blast_web;
GRANT SELECT, INSERT ON social_account_reports TO blast_web;
