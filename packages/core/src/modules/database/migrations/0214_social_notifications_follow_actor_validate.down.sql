-- Postgres cannot un-validate a constraint, so going back replaces it with an
-- identical `NOT VALID` copy, 0213's state. No scan.
ALTER TABLE social_notifications
  DROP CONSTRAINT social_notifications_follow_actor,
  ADD CONSTRAINT social_notifications_follow_actor CHECK (kind = 'follow' OR actor_account_id IS NULL) NOT VALID;
