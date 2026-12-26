SET LOCAL lock_timeout = '3s';

-- Without the column every order reads as USDC, so an order in SUI would be refunded in the wrong coin.
LOCK TABLE mission_control_coin_name IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mission_control_coin_name WHERE currency = 'SUI' AND amount_units > 0) THEN
    RAISE EXCEPTION 'Coin names were sold in SUI: keep the currency column.';
  END IF;
END $$;
ALTER TABLE mission_control_coin_name DROP COLUMN currency;
-- A price in SUI would read as USDC too: without it the server sells names at its own USDC price.
DELETE FROM mission_control_sale_price WHERE product = 'coin_name' AND currency = 'SUI';
ALTER TABLE mission_control_sale_price DROP COLUMN currency;
