-- Rolling this back drops the coin-name orders, and nothing else. The
-- `coin_name` intent stays in the reservation constraints for the reason 0185
-- gives: those rows record real USDC that real buyers paid.
DROP TABLE mission_control_coin_name;
