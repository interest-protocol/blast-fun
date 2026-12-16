-- Older clients cannot display curve events. Their read watermark must never clear them.
ALTER TABLE social_notification_reads ADD COLUMN curve_read_through BIGINT NOT NULL DEFAULT 0;
