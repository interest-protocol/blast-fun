-- Older clients cannot display curve events. Their read watermark must never clear them.
ALTER TABLE social_notification_reads ADD COLUMN curve_read_through BIGINT NOT NULL DEFAULT 0;
ALTER TABLE social_notifications ADD CONSTRAINT social_notification_one_subject
  CHECK (launch_id IS NULL OR presale_id IS NULL) NOT VALID;
-- Separate index ranges for the two watermarks, including accounts with only curve alerts.
CREATE INDEX social_notifications_legacy_unread_idx ON social_notifications (account_id, notification_id)
  WHERE read_at IS NULL AND launch_id IS NULL;
CREATE INDEX social_notifications_curve_unread_idx ON social_notifications (account_id, notification_id)
  WHERE read_at IS NULL AND launch_id IS NOT NULL;
