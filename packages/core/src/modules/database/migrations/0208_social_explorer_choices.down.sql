-- An account that chose DevXplorer or tide returns to the default, Suiscan.
UPDATE social_accounts SET explorer = 'suiscan' WHERE explorer NOT IN ('suiscan', 'suivision');

ALTER TABLE social_accounts
  DROP CONSTRAINT social_accounts_explorer,
  ADD CONSTRAINT social_accounts_explorer CHECK (explorer IN ('suiscan', 'suivision'));
