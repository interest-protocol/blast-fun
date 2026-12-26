SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION social_operator_log_admin_console_only()
RETURNS trigger LANGUAGE plpgsql
-- Pinned so a temp table named pg_class cannot stand in for the catalog.
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = TG_RELID), 'USAGE')
     AND (NEW.operator_id IS DISTINCT FROM 'admin-console'
       OR NEW.action NOT IN ('coin.trust.set', 'coin.trust.clear', 'sale.trust.set', 'sale.trust.clear', 'coin.x.set', 'coin.x.clear')
       OR btrim(coalesce(NEW.reason, '')) = '') THEN
    RAISE EXCEPTION 'social_operator_log: only the admin website''s verified-mark rows may be appended by %', current_user
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE VIEW social_post_quantum_launches WITH (security_barrier) AS
SELECT coin_type, published_launch_id, publication #>> '{steps,create_launch,digest}' AS launch_digest,
  publication #>> '{steps,publish_coin,digest}' AS publish_digest
FROM social_launch_drafts
WHERE published_launch_id IS NOT NULL AND publication ? 'postQuantum';

DROP TABLE IF EXISTS social_coin_quantum_proof;
DROP TABLE IF EXISTS mission_control_sale_price;
DROP TABLE IF EXISTS mission_control_banned_coin_name;
