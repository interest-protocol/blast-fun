-- Coins you follow notify you (Jose, 2026-12-18).
--
-- The social worker sends a followed coin's news (its dev's trades and claims,
-- vestings, airdrops, its graduation) to everyone who starred it. It reads the
-- stars by coin through `social_watchlist_presale_idx` (0168) and writes
-- nothing there.
GRANT SELECT ON TABLE social_watchlist TO blast_watcher;

-- Such a row is still a `follow` (the kind every open tab can parse), but the
-- one who acted may have no account the naming rule names: a coin's dev
-- without a public Blast account, whose actions still reach the coin's
-- followers ("The dev sold …"). So a
-- `follow` no longer has to name an actor; only a `follow` may.
--
-- `NOT VALID`, and 0214 validates it, for the reason 0183 gives: this
-- `ALTER TABLE` takes `ACCESS EXCLUSIVE`, which the runner would hold through a
-- scan in the same file.
SET LOCAL lock_timeout = '3s';

ALTER TABLE social_notifications
  DROP CONSTRAINT social_notifications_follow_actor,
  ADD CONSTRAINT social_notifications_follow_actor CHECK (kind = 'follow' OR actor_account_id IS NULL) NOT VALID;
