-- Going back forgets which expired buys were proved dead; a later release asks about them again.
SET LOCAL lock_timeout = '2s';
ALTER TABLE presale_sponsor_reservations DROP COLUMN never_runs_at;
DROP INDEX IF EXISTS presale_sponsor_reservations_expired_buys;
DROP INDEX IF EXISTS presale_sponsor_reservations_executed_buys;
