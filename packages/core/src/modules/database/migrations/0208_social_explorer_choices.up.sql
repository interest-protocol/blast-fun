-- Settings → Explorer also offers DevXplorer and tide (2026-12-17). The
-- check widens; every stored value stays valid, so no row is rewritten.
-- `NOT VALID` then `VALIDATE` keeps the table's lock to the brief catalog
-- change while the existing rows are checked.
ALTER TABLE social_accounts
  DROP CONSTRAINT social_accounts_explorer,
  ADD CONSTRAINT social_accounts_explorer
    CHECK (explorer IN ('devxplorer', 'suiscan', 'suivision', 'tide')) NOT VALID;

ALTER TABLE social_accounts VALIDATE CONSTRAINT social_accounts_explorer;
