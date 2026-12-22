-- A coin can hold many names (Jose 2026-12-22): `x69`, `x69army` and `x69grind`
-- can each be bought and all open X69. A name still opens one coin only
-- (`mission_control_coin_name_live_name`). The coin's own lookups keep an index.
SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS mission_control_coin_name_coin_live
  ON mission_control_coin_name (coin_key)
  WHERE state IN ('held', 'paid');
DROP INDEX IF EXISTS mission_control_coin_name_live_coin;
