-- One-tap launch creator claim: both of a migrated launch's fee ledgers, the curve's and the
-- vault's, in one transaction (`claim_launch_all_fees`). Its key names the ledgers it took, and
-- the social worker settles it only when each shows its own claim event.
ALTER TABLE social_transactions DROP CONSTRAINT social_transactions_kind_check;
ALTER TABLE social_transactions ADD CONSTRAINT social_transactions_kind_check CHECK (kind IN (
  'commit','claim_refund','claim_tokens','claim_vesting','deposit','withdraw','trade_buy','trade_sell','vesting_create','vesting_claim','vesting_cancel','vesting_close','collect_fees','claim_residuals','claim_launch_fees','claim_launch_lp_fees','claim_launch_all_fees'
));
-- The worker's open-claim scan covers the combined kind too.
DROP INDEX social_transactions_open_launch_claims_idx;
CREATE INDEX social_transactions_open_launch_claims_idx ON social_transactions(created_at_ms,tx_id)
  WHERE state='submitted' AND kind IN ('claim_launch_fees','claim_launch_lp_fees','claim_launch_all_fees');
