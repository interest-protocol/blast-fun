import type { Pool } from "pg";

import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import {
  autocommitRead,
  autocommitWrite,
  withTransaction,
} from "@blast/core/modules/database/transaction.ts";
import { telegramWalletMemberSql } from "../membership.ts";
import type { TelegramLink } from "../store.ts";

export type PublishWallet = (did: string, address: string) => Promise<boolean>;

export interface WalletProjection {
  begin(link: TelegramLink): Promise<PublishWallet | null>;
  address(link: TelegramLink): Promise<string | null>;
}

const TABLE = "social_telegram_wallet_projection";
export const GRANT = `l.bot_id = $1 AND l.account_id = $2 AND l.telegram_id = $3
  AND l.grant_id = $4 AND l.address = $5`;
const MEMBER = telegramWalletMemberSql("l.account_id", "l.address");
// The primary wallet cache is keyed by DID. Conflicting claims to the
// same address must disable both refresh and use of an existing projection.
const OWNER = `(SELECT min(w.privy_did) FROM presale_embedded_wallets w
  WHERE w.address = l.address HAVING count(*) = 1)`;

export const VERIFIED = `${MEMBER} AND p.primary_address = l.address AND p.address <> l.address
  AND p.owner_hash = sha256(convert_to(${OWNER},'UTF8'))
  AND NOT EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address = p.address)`;
export const EXPIRED = "p.verified_at <= statement_timestamp() - interval '5 minutes'";
export const REQUESTED =
  "p.refresh_requested_at BETWEEN statement_timestamp() - interval '10 seconds' AND statement_timestamp()";

export const PUBLISH = `UPDATE social_telegram_wallet_projection p
  SET owner_hash = sha256(convert_to($6::text,'UTF8')), address = $7
  FROM social_telegram_links l
  WHERE ${GRANT} AND ${MEMBER} AND ${OWNER} = $6 AND l.address <> $7
    AND p.grant_id = l.grant_id AND p.primary_address = l.address
    AND p.generation = $8 AND p.address IS NULL
    AND p.verified_at <= statement_timestamp()
    AND p.verified_at > statement_timestamp() - interval '5 minutes'
    AND NOT EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address = $7)`;

export function projectionKeys(botId: string, link: TelegramLink) {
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
        WHERE ${GRANT} AND ${VERIFIED} AND p.verified_at <= statement_timestamp() AND NOT (${EXPIRED})`,
        projectionKeys(botId, link),
      );
      return result.rows[0]?.address ?? null;
    },
  };
}

/** Replace the last check before calling Privy. On failure the new row stays empty. */
export function createWalletProjection(pool: Pool, botId: string): WalletProjection {
  return {
    ...createWalletProjectionReader(pool, botId),
    async begin(link): Promise<PublishWallet | null> {
      const values = projectionKeys(botId, link);
      const generation = await withTransaction(pool, async (tx) => {
        const db = tx.forModule("social");
        const grant = await db.read(
          `SELECT 1 FROM social_telegram_links l WHERE ${GRANT} FOR UPDATE OF l`,
          values,
        );
        if (!grant.rowCount) return null;
        await db.write(TABLE, `DELETE FROM social_telegram_wallet_projection WHERE grant_id=$1`, [
          link.grantId,
        ]);
        const result = await db.write<{ generation: string }>(
          TABLE,
          `INSERT INTO social_telegram_wallet_projection (grant_id, primary_address)
           VALUES ($1, $2) RETURNING generation`,
          [link.grantId, link.address],
        );
        return result.rows[0]?.generation;
      });
      if (!generation) return null;

      // No transaction spans a provider call. Only this pending generation
      // can publish, once, within five minutes of starting verification.
      return async (did, address) => {
        if (!isSuiAddress(address) || !/^did:privy:[A-Za-z0-9_-]{1,128}$/.test(did)) return false;
        const result = await autocommitWrite(pool, "social", TABLE, PUBLISH, [
          ...values,
          did,
          address,
          generation,
        ]);
        return result.rowCount === 1;
      };
    },
  };
}
