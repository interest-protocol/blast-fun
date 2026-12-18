-- Which links are shown by name, for blast-infra's Smart Money grouping (`chain_read_v1.smart_money_wallets`).
--
-- `portfolio_shared` is true exactly when the wallet page names the wallet now: its one owner is public,
-- sharing and shows its portfolio, and has a callsign. The web's own reads take that rule from
-- `shownWalletsOfSql` (`read-model/naming.ts`); this view repeats it for the reason 0216 repeats the
-- ownership rule, and the home integration test holds the two to the same wallets. It is the last column,
-- so a reader of 0216's columns is unaffected.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW social_account_wallet_links WITH (security_barrier) AS
SELECT o.account_id,
       o.address,
       floor(extract(epoch FROM o.linked_at) * 1000)::bigint AS linked_at_ms,
       (a.deleted_at IS NULL AND a.privacy <> 'private' AND i.callsign IS NOT NULL) AS listed,
       (a.portfolio_public AND a.privacy = 'public' AND a.sharing_since IS NOT NULL
         AND a.sharing_since <= now() AND o.linked_at <= now() AND i.callsign IS NOT NULL) AS portfolio_shared
FROM (
  SELECT address, account_id, linked_at
  FROM (
    SELECT
      linked.*,
      row_number() OVER (PARTITION BY address ORDER BY linked_at, source) AS rank,
      min(account_id::text) OVER (PARTITION BY address) = max(account_id::text) OVER (PARTITION BY address) AS sole
    FROM (
      SELECT w.sui_address AS address, a.account_id, w.verified_at AS linked_at, 'mission_control'::text AS source
      FROM mission_control_account_wallets w
      JOIN social_accounts a ON a.profile_id = w.profile_id AND a.deleted_at IS NULL
      UNION ALL
      SELECT e.address, a.account_id, e.resolved_at, 'presale_embedded'
      FROM presale_embedded_wallets e
      JOIN social_accounts a ON a.privy_did = e.privy_did AND a.deleted_at IS NULL
      UNION ALL
      SELECT e.address, a.account_id, e.resolved_at, 'presale_embedded'
      FROM presale_embedded_wallets e
      JOIN mission_control_account_identities i ON i.provider = 'privy' AND i.provider_subject = e.privy_did
      JOIN social_accounts a ON a.profile_id = i.profile_id AND a.deleted_at IS NULL
      UNION ALL
      SELECT w.address, w.account_id, w.verified_at, 'social'
      FROM social_account_wallets w
      JOIN social_accounts a ON a.account_id = w.account_id AND a.deleted_at IS NULL
    ) AS linked
  ) AS ranked
  WHERE rank = 1 AND sole
) AS o
JOIN social_accounts a ON a.account_id = o.account_id
JOIN social_account_identities i ON i.account_id = o.account_id;

-- The revision also moves on the two account columns only this rule reads.
DROP TRIGGER social_account_wallet_links_bump_update ON social_accounts;
CREATE TRIGGER social_account_wallet_links_bump_update AFTER UPDATE OF deleted_at, privacy, callsign, profile_id, privy_did, portfolio_public, sharing_since ON social_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();
