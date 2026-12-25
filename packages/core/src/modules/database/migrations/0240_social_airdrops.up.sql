-- An airdrop goes from the sender's browser straight to Sui, so only that browser knew of one that hangs: from another
-- one the same airdrop could be started beside it and pay every wallet twice. Each batch is written here right before
-- it is sent, and a wallet has one open airdrop at a time.
--
-- Runs before the API that writes to it. Only new tables, so nothing waits for a lock.
CREATE TABLE social_airdrop_runs (
  run_id UUID PRIMARY KEY,
  sender TEXT NOT NULL CHECK (sender ~ '^0x[0-9a-f]{64}$'),
  batches INTEGER NOT NULL CHECK (batches BETWEEN 1 AND 100),
  started_at_ms BIGINT NOT NULL,
  -- Set once a later airdrop took over: this one may send nothing more.
  closed_at_ms BIGINT
);
CREATE UNIQUE INDEX social_airdrop_runs_open ON social_airdrop_runs (sender) WHERE closed_at_ms IS NULL;

CREATE TABLE social_airdrop_sends (
  digest TEXT PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES social_airdrop_runs(run_id),
  batch INTEGER NOT NULL CHECK (batch >= 0),
  -- The last time these signed bytes were about to go out.
  sent_at_ms BIGINT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('sent', 'executed', 'failed', 'never_sent'))
);
CREATE INDEX social_airdrop_sends_run ON social_airdrop_sends (run_id);

REVOKE ALL ON social_airdrop_runs, social_airdrop_sends FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON social_airdrop_runs, social_airdrop_sends TO blast_web;
