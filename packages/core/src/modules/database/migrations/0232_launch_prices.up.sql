SET LOCAL lock_timeout = '3s';

-- The admin website also sets what launching a coin costs and what a
-- post-quantum coin costs, in whole SUI. Launching a coin may be free.
ALTER TABLE mission_control_sale_price
  DROP CONSTRAINT mission_control_sale_price_product_check,
  ADD CONSTRAINT mission_control_sale_price_product_check
    CHECK (product IN ('coin_name', 'boost', 'presale', 'coin_launch', 'post_quantum')),
  DROP CONSTRAINT mission_control_sale_price_amount_check,
  ADD CONSTRAINT mission_control_sale_price_amount_check
    CHECK (amount <= 100000 AND amount >= CASE product WHEN 'coin_launch' THEN 0 ELSE 1 END);
