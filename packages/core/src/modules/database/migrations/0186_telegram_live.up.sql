-- A separate login inherits just this role. The indexer owner grants access
-- to the public views independently (apps/workers/scripts/telegram-reader.sql).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'blast_telegram') THEN
    BEGIN
      CREATE ROLE blast_telegram NOLOGIN;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'blast_telegram'
      AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member = 'blast_telegram'::regrole) THEN
    RAISE EXCEPTION 'blast_telegram must be an unprivileged NOLOGIN role';
  END IF;
END
$$;

-- The feed row is the lock for collection, claims and the group-wide send budget.
CREATE TABLE telegram_feeds (
  feed text PRIMARY KEY CHECK (feed IN ('dry-run','live')),
  binding text NOT NULL,
  checkpoint bigint NOT NULL,
  checkpoint_ms bigint NOT NULL,
  next_send_ms bigint NOT NULL DEFAULT 0,
  trade_sends bigint[] NOT NULL DEFAULT '{}',
  paused boolean NOT NULL DEFAULT false
);

CREATE TABLE telegram_launches (
  feed text NOT NULL REFERENCES telegram_feeds,
  launch text NOT NULL,
  peak integer NOT NULL CHECK (peak BETWEEN 0 AND 10000),
  progress integer NOT NULL CHECK (progress BETWEEN 0 AND 10000),
  graduated boolean NOT NULL,
  PRIMARY KEY (feed, launch)
);

CREATE TABLE telegram_posts (
  feed text NOT NULL REFERENCES telegram_feeds,
  source text NOT NULL,
  launch text NOT NULL,
  event_ms bigint NOT NULL,
  priority smallint NOT NULL,
  post jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','sending','sent','preview','uncertain','rejected','superseded')),
  attempts integer NOT NULL DEFAULT 0,
  failures integer NOT NULL DEFAULT 0,
  claim uuid,
  claimed_ms bigint,
  message_id bigint,
  PRIMARY KEY (feed, source)
);
CREATE INDEX telegram_queue ON telegram_posts(feed, priority, event_ms, source) WHERE status = 'queued';
CREATE INDEX telegram_inflight ON telegram_posts(feed, claim) WHERE status = 'sending';
CREATE INDEX telegram_done ON telegram_posts(feed,event_ms) WHERE status IN ('preview','sent','superseded');

REVOKE ALL ON telegram_feeds, telegram_launches, telegram_posts FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO blast_telegram;
GRANT SELECT, INSERT, UPDATE ON telegram_feeds, telegram_launches, telegram_posts TO blast_telegram;
GRANT DELETE ON telegram_posts TO blast_telegram;
