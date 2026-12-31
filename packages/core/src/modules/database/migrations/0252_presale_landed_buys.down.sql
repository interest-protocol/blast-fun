SET LOCAL lock_timeout = '2s';
-- On a table in use, drop it by hand first, which blocks nobody: DROP INDEX CONCURRENTLY.
DROP INDEX IF EXISTS presale_sponsor_reservations_landed_buys;
