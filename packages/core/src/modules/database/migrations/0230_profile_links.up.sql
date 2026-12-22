-- Handles only, by service (`PROFILE_LINKS`). The page builds each address, so no stored value can point elsewhere.
ALTER TABLE social_accounts
  ADD COLUMN links jsonb CHECK (jsonb_typeof(links) = 'object' AND links <> '{}' AND octet_length(links::text) <= 1024);
