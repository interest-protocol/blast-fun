ALTER TABLE social_bridge_withdraw_claims
  ADD COLUMN flow TEXT NOT NULL DEFAULT 'circle',
  ADD COLUMN bridge_details JSONB,
  ADD CONSTRAINT social_bridge_withdraw_claims_flow
    CHECK ((flow = 'circle' AND bridge_details IS NULL) OR
           (flow = 'mayan' AND bridge_details IS NOT NULL AND jsonb_typeof(bridge_details) = 'object'));

ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out'));
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out')));

ALTER TABLE presale_sponsor_budget_attempts DROP CONSTRAINT presale_sponsor_budget_attempts_refusal_reason_check;
ALTER TABLE presale_sponsor_budget_attempts ADD CONSTRAINT presale_sponsor_budget_attempts_refusal_reason_check
  CHECK (refusal_reason IN ('presale_sponsor_ip','presale_sponsor_account_daily','presale_sponsor_global','open_reservations','claim_busy','mayan_bridge_out_account_daily','mayan_bridge_out_global_daily'));

CREATE INDEX social_mayan_bridge_out_account ON social_bridge_withdraw_claims (account_id) WHERE flow = 'mayan';
