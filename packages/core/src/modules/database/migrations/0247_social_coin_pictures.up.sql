-- Whether a published coin's picture starts blurred (Jose, 2026-12-30: nude and violent pictures stay covered until
-- someone asks). Only pictures Blast stores, by the first half of their file's name (`storedPictureId`). The social worker asks OpenAI's moderation service once per picture; the website reads
-- the covered ones. A person corrects an answer by updating `covered`: the worker never touches a row that has one.
CREATE TABLE social_coin_pictures (
  picture text PRIMARY KEY CHECK (picture ~ '^[a-f0-9]{32}$'),
  -- Null until the service has answered.
  covered boolean,
  checked_at timestamptz,
  -- How often it was asked about, so one that never gets an answer is not asked about for ever.
  attempts smallint NOT NULL DEFAULT 0,
  retry_at timestamptz,
  CONSTRAINT social_coin_pictures_checked CHECK ((covered IS NULL) = (checked_at IS NULL))
);
CREATE INDEX social_coin_pictures_covered_idx ON social_coin_pictures (checked_at DESC) WHERE covered;

REVOKE ALL ON social_coin_pictures FROM PUBLIC;
GRANT SELECT ON social_coin_pictures TO blast_web;
GRANT SELECT, INSERT, UPDATE ON social_coin_pictures TO blast_watcher;
