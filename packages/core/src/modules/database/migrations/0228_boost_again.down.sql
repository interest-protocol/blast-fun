-- Fails, on purpose, while a coin holds two paid days: both were paid for.
CREATE UNIQUE INDEX IF NOT EXISTS mission_control_promoted_coin_live
  ON mission_control_promoted_coin (coin_key)
  WHERE state IN ('held', 'paid');
DROP INDEX IF EXISTS mission_control_promoted_coin_paid;
DROP INDEX IF EXISTS mission_control_promoted_coin_hold;
