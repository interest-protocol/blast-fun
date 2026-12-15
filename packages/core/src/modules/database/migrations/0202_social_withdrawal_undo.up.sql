SET LOCAL lock_timeout = '3s';

-- Existing and new accounts send immediately until the owner opts in.
ALTER TABLE social_accounts
  ADD COLUMN withdrawal_undo BOOLEAN NOT NULL DEFAULT false;
