-- Fails, on purpose, once a coin holds two live names: both were paid for.
CREATE UNIQUE INDEX IF NOT EXISTS mission_control_coin_name_live_coin
  ON mission_control_coin_name (coin_key)
  WHERE state IN ('held', 'paid');
DROP INDEX IF EXISTS mission_control_coin_name_coin_live;
