-- Refused once anyone has traded perps here: these rows are the only record of an account's proof and of a stop's values.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_app_perp_accounts) OR EXISTS (SELECT 1 FROM social_app_perp_stops) OR EXISTS (SELECT 1 FROM social_app_perp_terms)
    OR EXISTS (SELECT 1 FROM social_app_orders WHERE side LIKE 'perp\_%') OR EXISTS (SELECT 1 FROM presale_sponsor_reservations WHERE intent = 'perp') THEN
    RAISE EXCEPTION 'the app has perps, so 0245 stays' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
END
$$;
DROP TABLE social_app_perp_terms, social_app_perp_stop_service, social_app_perp_stop_runs, social_app_perp_stops, social_app_perp_accounts;
ALTER TABLE social_app_order_steps DROP COLUMN result;
ALTER TABLE social_app_order_steps DROP CONSTRAINT social_app_order_steps_pays;
ALTER TABLE social_app_order_steps ADD CONSTRAINT social_app_order_steps_pays CHECK (built IS NULL OR pay_atoms > 0);
ALTER TABLE social_app_order_steps DROP CONSTRAINT social_app_order_steps_kind_check;
ALTER TABLE social_app_order_steps ADD CONSTRAINT social_app_order_steps_kind_check CHECK (kind IN ('move', 'buy', 'sell', 'send'));
ALTER TABLE social_app_orders DROP CONSTRAINT social_app_orders_side_check;
ALTER TABLE social_app_orders ADD CONSTRAINT social_app_orders_side_check CHECK (side IN ('buy', 'sell', 'withdraw'));

ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name'));
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name')));
