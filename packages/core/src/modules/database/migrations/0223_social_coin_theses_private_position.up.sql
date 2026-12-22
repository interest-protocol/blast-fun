SET LOCAL lock_timeout = '3s';

-- A thesis is stamped from its author's shared wallets (`sharedWalletsOfSql` in
-- `packages/core/src/modules/social/read-model/naming.ts`). Without one it carries no
-- position: every position column is null, never 0. Grants are 0217's: they are on the
-- table, and no column is added.
--
-- wallets_digest: md5 of the author's sorted shared addresses at posting.
-- eligibility: what the shared wallets show; null when they hold none of the coin and no trade
-- of it by them is known.
ALTER TABLE social_coin_theses
  ALTER COLUMN eligibility DROP NOT NULL,
  ALTER COLUMN wallets_digest DROP NOT NULL,
  ALTER COLUMN as_of_checkpoint DROP NOT NULL,
  ALTER COLUMN as_of_ms DROP NOT NULL,
  ALTER COLUMN balance_atoms DROP NOT NULL,
  ALTER COLUMN decimals DROP NOT NULL;

-- A thesis posted before this migration was stamped from every linked wallet, which the new
-- rule can't restate. It keeps its text and carries no position.
UPDATE social_coin_theses SET
  eligibility = NULL, wallets_digest = NULL, as_of_checkpoint = NULL, as_of_ms = NULL, balance_atoms = NULL, decimals = NULL,
  supply_atoms = NULL, price_usd = NULL, basis_complete = false,
  avg_entry_usd = NULL, bought_usd = NULL, sold_usd = NULL, realized_usd = NULL;

-- A position is whole or absent.
ALTER TABLE social_coin_theses
  ADD CONSTRAINT social_coin_theses_position_whole
    CHECK (num_nonnulls(wallets_digest, as_of_checkpoint, as_of_ms, balance_atoms, decimals) IN (0, 5)),
  ADD CONSTRAINT social_coin_theses_position_absent
    CHECK (balance_atoms IS NOT NULL OR (NOT basis_complete AND num_nonnulls(eligibility, supply_atoms, price_usd) = 0)),
  ADD CONSTRAINT social_coin_theses_position_eligibility
    CHECK (eligibility IS NOT NULL OR balance_atoms IS NULL OR balance_atoms = 0);
