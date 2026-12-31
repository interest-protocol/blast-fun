import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { sharedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";

/** $1 linked addresses: each one shared now, with the account that shares it (`sharedWalletsOfSql`). $2 the reader, or null: nothing of an account that blocked them. */
export const SHARED_WALLETS_SQL = `SELECT s.account_id::text AS account_id, s.address FROM (${sharedWalletsOfSql("$1::text[]")}) s
  WHERE $2::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM social_account_blocks b WHERE b.blocker_account_id = s.account_id AND b.blocked_account_id = $2::uuid)`;

/**
 * Each account's shared wallets among its linked ones, in one statement; empty for an account that shares none.
 * Read on the primary, where a setting, a block or a revoked link is current. `readerId`: the account that is to see them.
 */
export async function readSharedWallets(
  db: ReadableDatabase,
  linkedOf: ReadonlyMap<string, readonly string[]>,
  readerId: string | null = null,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const shared = new Map<string, string[]>([...linkedOf.keys()].map((account) => [account, []]));
  const linked = [...new Set([...linkedOf.values()].flat())];
  if (linked.length === 0) return shared;
  const { rows } = await db.read<{ account_id: string; address: string }>(SHARED_WALLETS_SQL, [linked, readerId]);
  for (const row of rows) shared.get(row.account_id)?.push(row.address);
  return shared;
}
