-- Launch (`/launch`): every publication digest a draft let go of while it could still land
-- (#323 gap 2, #596 box 4). A draft keeps only its current plan per step, so a replaced
-- `create_launch` (first buy changed, quotes expired, built without quotes), an abandoned first
-- step, a reopened first step and a renewed prepayment would otherwise be forgotten, and a late
-- landing of one could never be matched to its draft. `store.ts` (`recordSupersededPlan`) writes a
-- row in the same transaction as the write that drops the digest, under the draft's row lock; the
-- backend's sweep (`runtime.ts`, `recoverSupersededPlans`) settles each from the chain.
--
-- `outcome`: `open` may still land; `void` cannot (failed, proven dead, or the draft finished
-- another way); `landed` succeeded on chain; `adopted` was attached to its draft. `fence` is the
-- old bytes' gas owner, pinned gas (16 at most, else null) and validity window, so the sweep can
-- prove the bytes dead without them; `figures` are the amounts a later notice names. No foreign key
-- on `draft_id`: a draft can be deleted, and its history must still name the account.
--
-- Recording never refuses a replacement: a coin can launch only once, whichever of its creations
-- lands. Storage is bounded instead: past 256 open rows for a draft step the oldest goes, logged
-- first, unless it is tied to a separate payment or was seen on chain.
--
-- `deployment_fingerprint` is nullable: plans stored before fingerprints were recorded carry none
-- (`launchPublishPlanSchema` keeps it optional), and the backfill must not fail on them.
-- `reason` `expired` is reserved for wallet bytes past their validity window; nothing writes it yet.
SET LOCAL lock_timeout = '3s';

CREATE TABLE social_launch_superseded_plans (
  digest TEXT PRIMARY KEY CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  draft_id UUID NOT NULL,
  account_id UUID NOT NULL REFERENCES social_accounts (account_id),
  step TEXT NOT NULL CHECK (step IN ('publish_coin', 'create_launch', 'payment')),
  creator TEXT NOT NULL CHECK (creator ~ '^0x[0-9a-f]{64}$'),
  fee TEXT NOT NULL CHECK (fee IN ('wallet', 'sponsored', 'worker')),
  reason TEXT NOT NULL CHECK (reason IN ('failed', 'route_expired', 'unrouted', 'expired', 'first_buy_changed', 'reopened', 'abandoned', 'refunded', 'payment_renewed')),
  plan_version INTEGER NOT NULL CHECK (plan_version >= 1),
  deployment_fingerprint TEXT CHECK (char_length(deployment_fingerprint) <= 128),
  launchpad_original_package_id TEXT NOT NULL CHECK (launchpad_original_package_id ~ '^0x[0-9a-f]{64}$'),
  core_original_package_id TEXT CHECK (core_original_package_id ~ '^0x[0-9a-f]{64}$'),
  reservation_id UUID,
  fence JSONB CHECK (fence IS NULL OR (jsonb_typeof(fence) = 'object' AND octet_length(fence::text) <= 4096 AND NOT fence ? 'transaction')),
  figures JSONB CHECK (figures IS NULL OR (jsonb_typeof(figures) = 'object' AND octet_length(figures::text) <= 1024)),
  outcome TEXT NOT NULL DEFAULT 'open' CHECK (outcome IN ('open', 'void', 'landed', 'adopted')),
  landed JSONB CHECK (landed IS NULL OR (jsonb_typeof(landed) = 'object' AND octet_length(landed::text) <= 1024)),
  superseded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  checked_at TIMESTAMPTZ,
  next_check_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  CONSTRAINT social_launch_superseded_settled CHECK ((outcome = 'open') = (settled_at IS NULL))
);
CREATE INDEX social_launch_superseded_draft_idx ON social_launch_superseded_plans (draft_id, step, superseded_at DESC);
CREATE INDEX social_launch_superseded_due_idx ON social_launch_superseded_plans (next_check_at) WHERE next_check_at IS NOT NULL;
CREATE INDEX social_launch_superseded_landed_idx ON social_launch_superseded_plans (account_id) WHERE outcome = 'landed';

-- The web runtime (routes and the backend's sweep) is the only reader and writer.
REVOKE ALL ON TABLE social_launch_superseded_plans FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE social_launch_superseded_plans TO blast_web;

-- Only an abandoned draft still holds a superseded digest (its first step): every other site
-- overwrote or cleared it. Insert-only and idempotent; the sweep derives the fence from the
-- abandoned row's stored bytes.
INSERT INTO social_launch_superseded_plans (
  digest, draft_id, account_id, step, creator, fee, reason, plan_version, deployment_fingerprint,
  launchpad_original_package_id, core_original_package_id, reservation_id, superseded_at, next_check_at
)
SELECT publication #>> '{steps,publish_coin,digest}', draft_id, account_id, 'publish_coin', publication ->> 'creator', publication ->> 'fee', 'abandoned',
  (publication #>> '{steps,publish_coin,plan,version}')::int, publication #>> '{steps,publish_coin,plan,deployment_fingerprint}',
  publication #>> '{steps,publish_coin,plan,launchpad_original_package_id}', publication #>> '{steps,publish_coin,plan,core_original_package_id}',
  NULLIF(publication #>> '{steps,publish_coin,plan,steps,0,sponsorship,reservation_id}', '')::uuid, abandoned_at, now()
FROM social_launch_drafts
WHERE abandoned_at IS NOT NULL AND coin_type IS NULL AND published_launch_id IS NULL
  AND NOT (publication ? 'postQuantum') AND publication #>> '{steps,publish_coin,digest}' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
ON CONFLICT (digest) DO NOTHING;
