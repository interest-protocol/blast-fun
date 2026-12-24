-- Jose 2026-12-17: a Known deployer coin can carry the team's official X
-- account, set and cleared from the admin website beside the badge. The coin
-- page shows it as the coin's X link, in place of any X link from the launch.
--
-- The column lives on the mark's own row (`social_coin_trust`), so only a
-- marked coin can have one and clearing the mark clears it. It holds the bare
-- handle, never a URL: the page builds `https://x.com/<handle>`.
--
-- The web role may change only this column on an existing mark; the mark's
-- operator, time and note stay as the badge's set command wrote them. Each
-- change appends one `social_operator_log` row (`coin.x.set` or `coin.x.clear`)
-- in the same transaction, so the log's admin-website guard allows those two.
ALTER TABLE social_coin_trust
  ADD COLUMN official_x TEXT
    CHECK (official_x IS NULL OR official_x ~ '^[A-Za-z0-9_]{1,15}$');

GRANT UPDATE (official_x) ON TABLE social_coin_trust TO blast_web;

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
