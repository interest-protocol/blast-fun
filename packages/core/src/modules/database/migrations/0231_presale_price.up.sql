SET LOCAL lock_timeout = '3s';

-- The admin website also sets what creating a presale costs, in whole SUI.
ALTER TABLE mission_control_sale_price
  DROP CONSTRAINT mission_control_sale_price_product_check,
  ADD CONSTRAINT mission_control_sale_price_product_check CHECK (product IN ('coin_name', 'boost', 'presale'));

-- The fee agreed when the coin was published: its presale is created at that price, whatever it costs by then.
ALTER TABLE social_presale_publish_approvals
  ADD COLUMN presale_fee_mist bigint CHECK (presale_fee_mist > 0);
