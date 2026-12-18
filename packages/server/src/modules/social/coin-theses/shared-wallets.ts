import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { sharedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";

/** $1 linked addresses: each one shared now, with the account that shares it (`sharedWalletsOfSql`). */
export const SHARED_WALLETS_SQL = `SELECT s.account_id::text AS account_id, s.address FROM (${sharedWalletsOfSql("$1::text[]")}) s`;

/**
 * Each account's shared wallets among its linked ones, in one statement; empty for an account that shares none.
 * Read on the primary, where a setting or a revoked link is current.
 */
export async function readSharedWallets(
  db: ReadableDatabase,
  linkedOf: ReadonlyMap<string, readonly string[]>,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const shared = new Map<string, string[]>([...linkedOf.keys()].map((account) => [account, []]));
  const linked = [...new Set([...linkedOf.values()].flat())];
  if (linked.length === 0) return shared;
  const { rows } = await db.read<{ account_id: string; address: string }>(SHARED_WALLETS_SQL, [linked]);
  for (const row of rows) shared.get(row.account_id)?.push(row.address);
  return shared;
}
