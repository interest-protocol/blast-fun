-- Whether a published coin's picture starts blurred, by its address (Jose, 2026-12-30: nude and violent pictures stay
-- covered until someone asks). The social worker asks OpenAI's moderation service once per picture; the website reads
-- the covered ones. A person corrects an answer by updating `covered`: the worker never touches a row that has one.
CREATE TABLE social_coin_pictures (
  url text PRIMARY KEY CHECK (url ~ '^https://' AND char_length(url) <= 2048),
  -- Null until the service has answered.
  covered boolean,
  checked_at timestamptz,
  -- Pictures the service could not read, so one that never loads is not asked about for ever.
  attempts smallint NOT NULL DEFAULT 0,
  retry_at timestamptz,
  CONSTRAINT social_coin_pictures_checked CHECK ((covered IS NULL) = (checked_at IS NULL))
);
CREATE INDEX social_coin_pictures_covered_idx ON social_coin_pictures (checked_at DESC) WHERE covered;

REVOKE ALL ON social_coin_pictures FROM PUBLIC;
GRANT SELECT ON social_coin_pictures TO blast_web;
GRANT SELECT, INSERT, UPDATE ON social_coin_pictures TO blast_watcher;
