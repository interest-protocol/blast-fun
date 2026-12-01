ALTER TABLE social_referral_payments
  ADD COLUMN assets JSONB,
  DROP CONSTRAINT social_referral_payments_amount_atoms_check,
  ADD CONSTRAINT social_referral_payments_amount_atoms_check
    CHECK (amount_atoms >= 0 AND amount_atoms <= 18446744073709551615
      AND (amount_atoms > 0 OR assets IS NOT NULL)),
  ADD CONSTRAINT social_referral_payments_assets_check
    CHECK (assets IS NULL OR (jsonb_typeof(assets) = 'array' AND jsonb_array_length(assets) BETWEEN 1 AND 8));
GRANT SELECT (assets) ON social_referral_payments TO blast_web;

ALTER TABLE social_notifications
  ALTER COLUMN presale_id DROP NOT NULL,
  DROP CONSTRAINT social_notifications_kind_check,
  ADD CONSTRAINT social_notifications_kind_check
    CHECK (kind IN ('fill', 'follow', 'claim', 'funded', 'soon', 'unlock', 'call_up', 'referral_paid')) NOT VALID,
  ADD CONSTRAINT social_notifications_presale_required
    CHECK ((kind = 'referral_paid') = (presale_id IS NULL)) NOT VALID;
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_kind_check;
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_presale_required;
