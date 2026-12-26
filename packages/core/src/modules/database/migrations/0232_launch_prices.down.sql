SET LOCAL lock_timeout = '3s';

DELETE FROM mission_control_sale_price WHERE product IN ('coin_launch', 'post_quantum');
ALTER TABLE mission_control_sale_price
  DROP CONSTRAINT mission_control_sale_price_product_check,
  ADD CONSTRAINT mission_control_sale_price_product_check CHECK (product IN ('coin_name', 'boost', 'presale')),
  DROP CONSTRAINT mission_control_sale_price_amount_check,
  ADD CONSTRAINT mission_control_sale_price_amount_check CHECK (amount BETWEEN 1 AND 100000);
