SET LOCAL lock_timeout = '3s';

-- "Right-click to buy" (Jose, 2026-12-23): it spends money, so every account starts with it off.
ALTER TABLE social_accounts
  ADD COLUMN right_click_buy BOOLEAN NOT NULL DEFAULT false;
