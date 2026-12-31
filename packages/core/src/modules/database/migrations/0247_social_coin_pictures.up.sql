-- Whether a published coin's picture starts blurred (Jose, 2026-12-30: nude and violent pictures stay covered until
-- someone asks). Only pictures Blast stores, by the first half of their file's name (`storedPictureId`). The social worker asks OpenAI's moderation service once per picture; the website reads
-- the covered ones. A person corrects an answer by updating `covered`: the worker never touches a row that has one.
-- Going back keeps the table (0247's down), so going forward again finds it.
CREATE TABLE IF NOT EXISTS social_coin_pictures (
  picture text PRIMARY KEY CHECK (picture ~ '^[a-f0-9]{32}$'),
  -- Null until the service has answered.
  covered boolean,
  checked_at timestamptz,
  -- How often it could not be read: each time it waits longer, up to a day.
  attempts smallint NOT NULL DEFAULT 0,
  retry_at timestamptz,
  CONSTRAINT social_coin_pictures_checked CHECK ((covered IS NULL) = (checked_at IS NULL))
);
CREATE INDEX IF NOT EXISTS social_coin_pictures_covered_idx ON social_coin_pictures (picture) WHERE covered;

-- Seen by a person on New on 2026-12-30: a topless man on a coin named for it, and a man whose head is on fire.
INSERT INTO social_coin_pictures (picture, covered, checked_at) VALUES
  ('f30097331d60b2724794c82b3b8579b4', true, now()), ('2fe90199c40dce585094a7d2dba15d3a', true, now())
ON CONFLICT (picture) DO NOTHING;

REVOKE ALL ON social_coin_pictures FROM PUBLIC;
GRANT SELECT ON social_coin_pictures TO blast_web, blast_replica;
GRANT SELECT, INSERT, UPDATE ON social_coin_pictures TO blast_watcher;
