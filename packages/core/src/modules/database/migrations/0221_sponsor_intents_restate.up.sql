-- Restates which intents a gas-pool reservation may carry, after everything
-- else that rewrites the list. dev's 0175_mayan_bridge_out is main's 0174
-- under another name, so production has never recorded `0175` and will run it
-- in the release that brings it -- after 0219 and 0220, putting back its own
-- list, which ends at `bridge_out`. This file runs after it and restores every
-- intent `SPONSOR_INTENTS` serves (`packages/core/src/modules/sponsor/intents.ts`).
-- Re-runnable: on a database that already has the full list it changes nothing.
-- A later migration that adds an intent restates the whole list the same way.
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT IF EXISTS presale_sponsor_reservations_intent_check;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_intent_check
  CHECK (intent IN ('commit','claim','settle','cancel','reward_claim','withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name'));
ALTER TABLE presale_sponsor_reservations DROP CONSTRAINT IF EXISTS presale_sponsor_reservations_presale_by_intent;
ALTER TABLE presale_sponsor_reservations ADD CONSTRAINT presale_sponsor_reservations_presale_by_intent
  CHECK ((presale_id IS NULL) = (intent IN ('withdraw','trade','bridge_withdraw','create','vesting','creator_caps','launch_claim','bridge_out','promote','coin_name')));
