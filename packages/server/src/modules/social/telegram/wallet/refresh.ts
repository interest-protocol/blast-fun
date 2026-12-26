import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "pg";

import { autocommitWrite, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { TelegramLink } from "../store.ts";
import {
  PUBLISH,
  EXPIRED,
  GRANT,
  projectionKeys,
  REQUESTED,
  VERIFIED,
  type WalletProjection,
} from "./projection.ts";

const table = "social_telegram_wallet_projection";
type Claim = TelegramLink & {
  generation: string;
  requested: string;
  did: string;
  expected: string;
};
type Checks = {
  canUse(link: TelegramLink): Promise<boolean>;
  recover(accountId: string, did: string, main: string): Promise<{ address: string } | null>;
};

/** The poller can ask for a new check, never extend the age of a previous one. */
export function createWalletRefresh(pool: Pool, botId: string) {
  async function request(link: TelegramLink) {
    const result = await autocommitWrite(
      pool,
      "social",
      table,
      `UPDATE social_telegram_wallet_projection p
       SET refresh_requested_at = statement_timestamp(), refresh_claimed = false
       FROM social_telegram_links l
       WHERE p.grant_id = l.grant_id AND ${GRANT} AND ${VERIFIED} AND ${EXPIRED}
         AND (p.refresh_requested_at IS NULL OR p.refresh_requested_at < statement_timestamp() - interval '30 seconds')`,
      projectionKeys(botId, link),
    );
    return result.rowCount === 1;
  }

  async function claim(limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new RangeError("Invalid refresh limit");
    const result = await autocommitWrite<"social", Claim>(
      pool,
      "social",
      table,
      `UPDATE social_telegram_wallet_projection target SET refresh_claimed = true
       FROM (
         SELECT l.account_id AS "accountId", l.telegram_id AS "telegramId",
           l.grant_id AS "grantId", l.address,
           floor(extract(epoch FROM l.linked_at)*1000)::float8 AS "linkedAtMs",
           p.generation, p.address AS expected, w.privy_did AS did,
           extract(epoch FROM p.refresh_requested_at)::text AS requested
         FROM social_telegram_wallet_projection p
         JOIN social_telegram_links l USING (grant_id)
         JOIN presale_embedded_wallets w ON w.address = l.address
         WHERE l.bot_id = $1 AND NOT p.refresh_claimed AND ${REQUESTED}
           AND ${VERIFIED} AND ${EXPIRED}
         ORDER BY p.refresh_requested_at, p.grant_id LIMIT $2 FOR UPDATE OF p SKIP LOCKED
       ) due
       WHERE target.grant_id = due."grantId" AND target.generation = due.generation
       RETURNING due.*`,
      [botId, limit],
    );
    return result.rows;
  }

  // Only the API has the read-only Privy lookup. A missing wallet, changed owner,
  // timeout or failed check leaves the previous address expired.
  async function check({ generation, requested, did, expected, ...link }: Claim, checks: Checks) {
    if (!(await checks.canUse(link))) return;
    const wallet = await checks.recover(link.accountId, did, link.address);
    if (wallet?.address !== expected || !(await checks.canUse(link))) return;

    // Lock only after provider I/O. If publication fails, keep the expired
    // verification so another quote can request a check after cooldown.
    const keys = projectionKeys(botId, link);
    await withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const grant = await db.read(
        `SELECT 1 FROM social_telegram_links l WHERE ${GRANT} FOR UPDATE OF l`,
        keys,
      );
      if (!grant.rowCount) return;
      const removed = await db.write(
        table,
        `DELETE FROM social_telegram_wallet_projection p USING social_telegram_links l
         WHERE p.grant_id = l.grant_id AND ${GRANT} AND ${VERIFIED} AND ${EXPIRED} AND ${REQUESTED}
           AND p.refresh_claimed AND p.generation = $6 AND p.owner_hash = sha256(convert_to($7::text,'UTF8'))
           AND p.address = $8 AND extract(epoch FROM p.refresh_requested_at) = $9::numeric`,
        [...keys, generation, did, expected, requested],
      );
      if (!removed.rowCount) return;
      const fresh = await db.write<{ generation: string }>(
        table,
        `INSERT INTO social_telegram_wallet_projection (grant_id, primary_address)
         VALUES ($1, $2) RETURNING generation`,
        [link.grantId, link.address],
      );
      const published = await db.write(
        table,
        `${PUBLISH} AND extract(epoch FROM clock_timestamp()) - $9::numeric BETWEEN 0 AND 10`,
        [...keys, did, expected, fresh.rows[0]?.generation, requested],
      );
      if (published.rowCount !== 1) throw new Error("Wallet refresh publication failed");
    });
  }

  async function drain(checks: Checks, limit: number) {
    const rows = await claim(limit);
    await Promise.all(
      rows.map((row) =>
        check(row, checks).catch(() => observeMetric("telegram_wallet_refresh_failed")),
      ),
    );
  }

  return { request, drain };
}

// Only an explicit first quote may wait. Review and confirmation must use
// the normal fresh projection or fail immediately. A later tap can retry.
export function paperWallet(
  reader: Pick<WalletProjection, "address">,
  request?: (link: TelegramLink) => Promise<boolean>,
) {
  async function resolve(link: TelegramLink, initial: boolean) {
    const address = await reader.address(link);
    if (address || !initial || !request || !(await request(link))) return address;
    for (const ms of [250, 500, 750, 1000, 1500]) {
      await delay(ms);
      const verified = await reader.address(link);
      if (verified) return verified;
    }
    return null;
  }
  return async (link: TelegramLink, initial: boolean) => {
    const address = await resolve(link, initial);
    return address ? { network: "sui:mainnet" as const, address } : null;
  };
}
