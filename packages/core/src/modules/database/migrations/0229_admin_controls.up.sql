-- What the admin website can change besides the check mark (Jose 2026-12-22):
-- the quantum mark of a coin launched outside Blast, the price of a coin name
-- and of a boost, and the names nobody may have. Each change appends one
-- `social_operator_log` row in the same transaction, with its reason.
SET LOCAL lock_timeout = '3s';

-- The quantum mark. A coin launched through Blast's quantum wallet has it on its
-- own. For a coin from anywhere else a row here is the mark, and it is written
-- only after the chain showed that its publish was signed with a quantum-safe
-- (ML-DSA-65) key: `publish_digest` is that transaction, which anyone can open.
CREATE TABLE IF NOT EXISTS social_coin_quantum_proof (
  coin_type TEXT PRIMARY KEY
    CHECK (length(coin_type) <= 1024 AND coin_type ~ '^0x[0-9a-f]{64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+(<.+>)?$'),
  publish_digest TEXT NOT NULL CHECK (publish_digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  marked_by TEXT NOT NULL CHECK (char_length(marked_by) BETWEEN 1 AND 200),
  marked_at_ms BIGINT NOT NULL CHECK (marked_at_ms > 0),
  -- Why, for the operator. Never served to a browser.
  note TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500)
);
REVOKE ALL ON TABLE social_coin_quantum_proof FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON TABLE social_coin_quantum_proof TO blast_web;
GRANT SELECT ON TABLE social_coin_quantum_proof TO blast_replica;

-- Every read of the mark already goes through this view, so a marked coin shows
-- it wherever a Blast launch does. Only a Blast launch has the two launch
-- columns: a reader that means launches filters on `published_launch_id`. A coin
-- has one row: when Blast turns out to have launched it, the launch's own.
CREATE OR REPLACE VIEW social_post_quantum_launches WITH (security_barrier) AS
SELECT coin_type, published_launch_id, publication #>> '{steps,create_launch,digest}' AS launch_digest,
  publication #>> '{steps,publish_coin,digest}' AS publish_digest
FROM social_launch_drafts
WHERE published_launch_id IS NOT NULL AND publication ? 'postQuantum'
UNION ALL
SELECT coin_type, NULL, NULL, publish_digest FROM social_coin_quantum_proof proof
WHERE NOT EXISTS (
  SELECT 1 FROM social_launch_drafts launch
  WHERE launch.coin_type = proof.coin_type AND launch.published_launch_id IS NOT NULL AND launch.publication ? 'postQuantum');

-- Today's price of each thing Blast sells, set from the admin website. No row
-- means the price in the service's settings. Whole USDC for a name, whole SUI
-- for a boost. `revision` names the price list on every order
-- (`price_version` = `admin-<revision>`), so an order keeps its own price.
CREATE TABLE IF NOT EXISTS mission_control_sale_price (
  product TEXT PRIMARY KEY CHECK (product IN ('coin_name', 'boost')),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 100000),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mission_control_sale_price FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE mission_control_sale_price TO blast_web;
GRANT SELECT ON TABLE mission_control_sale_price TO blast_replica;

-- Names nobody may have, on top of the reserved list in the code.
CREATE TABLE IF NOT EXISTS mission_control_banned_coin_name (
  name TEXT PRIMARY KEY CHECK (name ~ '^[a-z0-9]{1,20}$' AND name !~ '^0x'),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  banned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mission_control_banned_coin_name FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON TABLE mission_control_banned_coin_name TO blast_web;
GRANT SELECT ON TABLE mission_control_banned_coin_name TO blast_replica;

CREATE OR REPLACE FUNCTION social_operator_log_admin_console_only()
RETURNS trigger LANGUAGE plpgsql
-- Pinned so a temp table named pg_class cannot stand in for the catalog.
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = TG_RELID), 'USAGE')
     AND (NEW.operator_id IS DISTINCT FROM 'admin-console'
       OR NEW.action NOT IN ('coin.trust.set', 'coin.trust.clear', 'sale.trust.set', 'sale.trust.clear', 'coin.x.set', 'coin.x.clear',
         'coin.quantum.set', 'coin.quantum.clear', 'price.set', 'coin_name.ban', 'coin_name.unban')
       OR btrim(coalesce(NEW.reason, '')) = '') THEN
    RAISE EXCEPTION 'social_operator_log: only the admin website''s own rows may be appended by %', current_user
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
