DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_bridge_withdraw_claims WHERE flow = 'mayan')
    OR EXISTS (SELECT 1 FROM presale_sponsor_reservations WHERE intent = 'bridge_out') THEN
    RAISE EXCEPTION 'cannot remove existing Mayan bridge history';
  END IF;
END;
$$;

DROP INDEX social_mayan_bridge_out_account;
ALTER TABLE presale_sponsor_budget_attempts DROP CONSTRAINT presale_sponsor_budget_attempts_refusal_reason_check;
ALTER TABLE presale_sponsor_budget_attempts ADD CONSTRAINT presale_sponsor_budget_attempts_refusal_reason_check
  CHECK (refusal_reason IN ('presale_sponsor_ip','presale_sponsor_account_daily','presale_sponsor_global','open_reservations','claim_busy'));

ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim'));
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim')));

ALTER TABLE social_bridge_withdraw_claims DROP CONSTRAINT social_bridge_withdraw_claims_flow,
  DROP COLUMN bridge_details, DROP COLUMN flow;
