SET LOCAL lock_timeout = '3s';

-- A refresh belongs to one generation of a previously verified address.
-- Replacing that projection or deleting its grant also cancels the request.
ALTER TABLE social_telegram_wallet_projection
  ADD COLUMN refresh_requested_at TIMESTAMPTZ,
  ADD COLUMN refresh_claimed BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX social_telegram_wallet_refresh_due
  ON social_telegram_wallet_projection (refresh_requested_at, grant_id)
  WHERE refresh_requested_at IS NOT NULL AND NOT refresh_claimed;

GRANT UPDATE (refresh_requested_at, refresh_claimed)
  ON TABLE social_telegram_wallet_projection TO blast_web;
