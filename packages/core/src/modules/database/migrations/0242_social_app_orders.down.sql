-- Refused once anyone has a wallet or an order here: they are the only record of where that money is.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_app_wallets) OR EXISTS (SELECT 1 FROM social_app_orders) THEN
    RAISE EXCEPTION 'the app has wallets or orders, so 0242 stays' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
END
$$;
DROP TABLE social_app_stock_terms, social_account_deletion_waits, social_app_order_steps, social_app_orders, social_app_wallets;
DROP FUNCTION social_app_order_steps_check_update();
