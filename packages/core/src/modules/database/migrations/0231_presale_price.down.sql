SET LOCAL lock_timeout = '3s';

ALTER TABLE social_presale_publish_approvals DROP COLUMN presale_fee_mist;

DELETE FROM mission_control_sale_price WHERE product = 'presale';
ALTER TABLE mission_control_sale_price
  DROP CONSTRAINT mission_control_sale_price_product_check,
  ADD CONSTRAINT mission_control_sale_price_product_check CHECK (product IN ('coin_name', 'boost'));
