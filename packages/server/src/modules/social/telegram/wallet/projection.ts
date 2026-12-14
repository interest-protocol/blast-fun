import type { Pool } from "pg";

import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { autocommitRead, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { telegramWalletMemberSql } from "../membership.ts";
import type { TelegramLink } from "../store.ts";

export interface WalletProjection {
  remember(link: TelegramLink, did: string, address: string): Promise<boolean>;
  clear(link: TelegramLink): Promise<boolean>;
  address(link: TelegramLink): Promise<string | null>;
}

const TABLE = "social_telegram_wallet_projection";
const GRANT = `l.bot_id = $1 AND l.account_id = $2 AND l.telegram_id = $3
  AND l.grant_id = $4 AND l.address = $5`;
const MEMBER = telegramWalletMemberSql("l.account_id", "l.address");
// The primary wallet cache is keyed by DID. Conflicting claims to the
// same address must disable both refresh and use of an existing projection.
const OWNER = `(SELECT min(w.privy_did) FROM presale_embedded_wallets w
  WHERE w.address = l.address HAVING count(*) = 1)`;

function keys(botId: string, link: TelegramLink) {
  return [botId, link.accountId, link.telegramId, link.grantId, link.address];
}

/** No provider credentials or wallet permissions are required by the poller. */
export function createWalletProjectionReader(
  pool: Pool,
  botId: string,
): Pick<WalletProjection, "address"> {
  return {
    async address(link) {
      const result = await autocommitRead<{ address: string }>(
        pool,
        "social",
        `
        SELECT p.address FROM social_telegram_wallet_projection p
        JOIN social_telegram_links l USING (grant_id)
        WHERE ${GRANT} AND ${MEMBER} AND p.primary_address = l.address AND p.address <> l.address
          AND p.owner_hash = sha256(convert_to(${OWNER},'UTF8'))
          AND p.verified_at <= statement_timestamp()
          AND p.verified_at > statement_timestamp() - interval '5 minutes'
          AND NOT EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address = p.address)`,
        keys(botId, link),
      );
      return result.rows[0]?.address ?? null;
    },
  };
}

/** The API supplies an address only after verifying the wallet owner with Privy. */
export function createWalletProjection(pool: Pool, botId: string): WalletProjection {
  async function replace(link: TelegramLink, verified?: { did: string; address: string }) {
    return withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const values = keys(botId, link);
      const grant = await db.read(
        `SELECT 1 FROM social_telegram_links l WHERE ${GRANT} FOR UPDATE OF l`,
        values,
      );
      if (!grant.rowCount) return false;
      // Only the database chooses the verification timestamp. A failed
      // refresh must not leave the previous address usable.
      await db.write(TABLE, `DELETE FROM social_telegram_wallet_projection WHERE grant_id=$1`, [
        link.grantId,
      ]);
      if (!verified) return true;
      const { did, address } = verified;
      if (
        !isSuiAddress(address) ||
        address === link.address ||
        !/^did:privy:[A-Za-z0-9_-]{1,128}$/.test(did)
      )
        return false;
      const result = await db.write(
        TABLE,
        `
        INSERT INTO social_telegram_wallet_projection (grant_id,owner_hash,primary_address,address)
        SELECT l.grant_id,sha256(convert_to($6::text,'UTF8')),l.address,$7
        FROM social_telegram_links l
        WHERE ${GRANT} AND ${MEMBER} AND ${OWNER} = $6 AND l.address <> $7
          AND NOT EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address = $7)`,
        [...values, did, address],
      );
      return result.rowCount === 1;
    });
  }
  return {
    ...createWalletProjectionReader(pool, botId),
    remember: (link, did, address) => replace(link, { did, address }),
    clear: (link) => replace(link),
  };
}
