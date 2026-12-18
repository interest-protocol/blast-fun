-- The stricter rule cannot hold rows that name nobody; they are notifications
-- of a coin's news, which retention would clear anyway.
DELETE FROM social_notifications WHERE kind = 'follow' AND actor_account_id IS NULL;
ALTER TABLE social_notifications
  DROP CONSTRAINT social_notifications_follow_actor,
  ADD CONSTRAINT social_notifications_follow_actor CHECK ((kind = 'follow') = (actor_account_id IS NOT NULL));
REVOKE SELECT ON TABLE social_watchlist FROM blast_watcher;
