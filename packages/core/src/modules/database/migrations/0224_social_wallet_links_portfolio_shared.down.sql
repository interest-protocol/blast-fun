SET LOCAL lock_timeout = '3s';

DROP TRIGGER social_account_wallet_links_bump_update ON social_accounts;
CREATE TRIGGER social_account_wallet_links_bump_update AFTER UPDATE OF deleted_at, privacy, callsign, profile_id, privy_did ON social_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION social_account_wallet_links_bump();

-- A view cannot lose a column in place: 0216's view again, with its grant.
DROP VIEW social_account_wallet_links;
CREATE VIEW social_account_wallet_links WITH (security_barrier) AS
SELECT o.account_id,
       o.address,
       floor(extract(epoch FROM o.linked_at) * 1000)::bigint AS linked_at_ms,
       (a.deleted_at IS NULL AND a.privacy <> 'private' AND i.callsign IS NOT NULL) AS listed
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
REVOKE ALL ON social_account_wallet_links FROM PUBLIC;
GRANT SELECT ON social_account_wallet_links TO blast_indexer;
