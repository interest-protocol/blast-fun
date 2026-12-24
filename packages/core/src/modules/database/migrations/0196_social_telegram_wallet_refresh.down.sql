SET LOCAL lock_timeout = '3s';
DROP INDEX social_telegram_wallet_refresh_due;
ALTER TABLE social_telegram_wallet_projection
  DROP COLUMN refresh_claimed,
  DROP COLUMN refresh_requested_at;
