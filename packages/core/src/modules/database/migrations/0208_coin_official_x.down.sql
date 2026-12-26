CREATE OR REPLACE FUNCTION social_operator_log_admin_console_only()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = TG_RELID), 'USAGE')
     AND (NEW.operator_id IS DISTINCT FROM 'admin-console'
       OR NEW.action NOT IN ('coin.trust.set', 'coin.trust.clear', 'sale.trust.set', 'sale.trust.clear')
       OR btrim(coalesce(NEW.reason, '')) = '') THEN
    RAISE EXCEPTION 'social_operator_log: only the admin website''s verified-mark rows may be appended by %', current_user
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE UPDATE (official_x) ON TABLE social_coin_trust FROM blast_web;
ALTER TABLE social_coin_trust DROP COLUMN official_x;
