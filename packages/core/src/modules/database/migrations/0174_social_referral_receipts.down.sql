-- A rollback must stop when it would erase recorded payment amounts or alerts.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_referral_payments WHERE assets IS NOT NULL)
     OR EXISTS (SELECT 1 FROM social_notifications WHERE kind = 'referral_paid') THEN
    RAISE EXCEPTION 'Referral receipts and alerts exist. Preserve them before rollback.';
  END IF;
END $$;

ALTER TABLE social_notifications
  DROP CONSTRAINT social_notifications_presale_required,
  ALTER COLUMN presale_id SET NOT NULL,
  DROP CONSTRAINT social_notifications_kind_check,
  ADD CONSTRAINT social_notifications_kind_check
    CHECK (kind IN ('fill', 'follow', 'claim', 'funded', 'soon', 'unlock', 'call_up'));

ALTER TABLE social_referral_payments
  DROP CONSTRAINT social_referral_payments_amount_atoms_check,
  DROP CONSTRAINT social_referral_payments_assets_check,
  DROP COLUMN assets,
  ADD CONSTRAINT social_referral_payments_amount_atoms_check
    CHECK (amount_atoms > 0 AND amount_atoms <= 18446744073709551615);
