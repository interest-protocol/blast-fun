SET LOCAL lock_timeout = '3s';

-- Restores 0059's and 0054's defaults. The settings each account had before 0211 are not restored.
ALTER TABLE social_accounts
  ALTER COLUMN sharing_since DROP DEFAULT,
  ALTER COLUMN portfolio_public SET DEFAULT false;
