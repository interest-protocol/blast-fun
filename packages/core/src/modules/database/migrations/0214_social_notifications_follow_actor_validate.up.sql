-- Validate what 0213 relaxed, outside the transaction that took the table's
-- `ACCESS EXCLUSIVE` lock (`SHARE UPDATE EXCLUSIVE` here, which readers and
-- writers do not wait on), as 0184 does for 0183.
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_follow_actor;
