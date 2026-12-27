-- What a trader asked Aftermath for with each Limit, stop loss or DCA order they signed (Jose, 2026-12-27: "it's good for
-- record keeping"). Sui keeps the transaction, but a limit order's price, stop loss and expiry are a hash in it until the
-- order runs, so without this row nobody can later compare the order with what was asked.
--
-- The browser reports it as it sends the order, so a row is the page's own account, not proof, and anyone who reads a
-- digest on Sui can report it too. So every different report of a transaction stays, and nobody can push out the trader's.
-- Where two differ, one recorded before its transaction landed is far more likely the trader's; no row proves it.
--
-- An open order's stop loss is private: no route returns these rows. The maintenance cleanup deletes them after a year.
-- Deleting an account keeps them until then, as it keeps the other money records.
CREATE TABLE mission_control_order_records (
  record_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tx_digest text NOT NULL CHECK (tx_digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('limit', 'dca')),
  -- The request as it went to Aftermath. A whole number there is text that ends in "n".
  request jsonb NOT NULL,
  -- What the trader set on the page: the coin and amount they paid with, the swap that turned it into the order's coin, and
  -- the market caps in dollars, with what was typed: a cap, or a percent from the coin's own.
  ticket jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
-- The page tries twice: the same report is kept once.
CREATE UNIQUE INDEX mission_control_order_records_report_idx
  ON mission_control_order_records (tx_digest, md5(request::text || ticket::text));
CREATE INDEX mission_control_order_records_wallet_idx ON mission_control_order_records (wallet, recorded_at);
CREATE INDEX mission_control_order_records_recorded_idx ON mission_control_order_records (recorded_at);

-- The web runtime writes a row once and never changes it. Its cleanup reads and deletes old ones.
REVOKE ALL ON TABLE mission_control_order_records FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON TABLE mission_control_order_records TO blast_web;
