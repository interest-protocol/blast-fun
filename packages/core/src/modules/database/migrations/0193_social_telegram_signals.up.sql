SET LOCAL lock_timeout = '3s';

-- A subscription is scoped to one private pairing. A new activation
-- timestamp fences events read before approval or a later resume.
CREATE TABLE social_telegram_signal_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id UUID NOT NULL REFERENCES social_telegram_links (grant_id) ON DELETE CASCADE,
  body JSONB NOT NULL CHECK (jsonb_typeof(body) = 'object' AND octet_length(body::text) <= 8192),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','active','paused','complete','cancelled')),
  effective_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (grant_id, id)
);
CREATE INDEX social_telegram_signal_active ON social_telegram_signal_rules USING gin (body jsonb_path_ops)
  WHERE state = 'active';

-- A job is both a durable match and an outbox entry. One row per trigger
-- or paper tick, never a signing instruction. A finished job without a
-- result was discarded on pause/cancel and still fences duplicate events.
CREATE TABLE social_telegram_signal_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id UUID NOT NULL,
  rule_id UUID NOT NULL,
  match_key TEXT NOT NULL CHECK (octet_length(match_key) BETWEEN 1 AND 1024),
  event JSONB CHECK (jsonb_typeof(event) = 'object' AND octet_length(event::text) <= 8192),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1024),
  tick INTEGER NOT NULL CHECK (tick > 0),
  due_at TIMESTAMPTZ NOT NULL,
  lease_id UUID,
  lease_until TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  result TEXT CHECK (char_length(result) BETWEEN 1 AND 4096),
  FOREIGN KEY (grant_id, rule_id) REFERENCES social_telegram_signal_rules (grant_id, id) ON DELETE CASCADE,
  UNIQUE (rule_id, match_key),
  CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CHECK (finished_at IS NULL OR lease_id IS NULL),
  CHECK (result IS NULL OR finished_at IS NOT NULL)
);
CREATE INDEX social_telegram_signal_due ON social_telegram_signal_jobs (due_at, id) WHERE finished_at IS NULL;
CREATE INDEX social_telegram_signal_pending ON social_telegram_signal_jobs (grant_id, due_at, id) WHERE finished_at IS NULL;
CREATE INDEX social_telegram_signal_history ON social_telegram_signal_jobs (grant_id, finished_at DESC, id DESC)
  WHERE result IS NOT NULL;

REVOKE ALL ON TABLE social_telegram_signal_rules, social_telegram_signal_jobs FROM PUBLIC;
GRANT SELECT, DELETE, INSERT (grant_id, body), UPDATE (state, effective_at)
  ON TABLE social_telegram_signal_rules TO blast_web;
GRANT SELECT, INSERT (grant_id, rule_id, match_key, event, reason, tick, due_at),
  UPDATE (due_at, lease_id, lease_until, finished_at, result) ON TABLE social_telegram_signal_jobs TO blast_web;
