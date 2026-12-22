-- A boosted coin can be paid for again while its day runs (Jose 2026-12-22): the
-- new day starts when the current one ends, so a coin can hold two paid rows.
-- Two buyers still cannot pay for one coin at the same moment.
SET LOCAL lock_timeout = '3s';
CREATE UNIQUE INDEX IF NOT EXISTS mission_control_promoted_coin_hold
  ON mission_control_promoted_coin (coin_key)
  WHERE state = 'held';
CREATE INDEX IF NOT EXISTS mission_control_promoted_coin_paid
  ON mission_control_promoted_coin (coin_key)
  WHERE state = 'paid';
DROP INDEX IF EXISTS mission_control_promoted_coin_live;
