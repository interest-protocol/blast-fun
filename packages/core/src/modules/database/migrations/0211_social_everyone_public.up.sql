SET LOCAL lock_timeout = '3s';

-- Everything on Blast is public (Jose, 2026-12-18): wallets, trades and portfolios are onchain, so
-- there is no private account, no "Public portfolio" switch and no sharing start to choose. Every
-- live account becomes public with a visible portfolio, sharing since it was created, so its whole
-- history shows. No route writes 'private' or turns a portfolio off any more; a closed account
-- (0171) keeps `privacy = 'private'`, which is what hides it.

-- New accounts are born public, sharing and with a visible portfolio (0097's trigger fills
-- `portfolio_public_since`). First, so the table lock is taken before any row lock.
ALTER TABLE social_accounts
  ALTER COLUMN portfolio_public SET DEFAULT true,
  ALTER COLUMN sharing_since SET DEFAULT now();

UPDATE social_accounts
SET privacy = 'public',
    portfolio_public = true,
    portfolio_public_since = created_at,
    sharing_since = created_at
WHERE deleted_at IS NULL;
