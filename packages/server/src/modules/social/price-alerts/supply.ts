import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRICE_TIP_READY } from "@blast/core/modules/social/prices/keyed.ts";

const SUPPLY_NOW_SQL = `SELECT supply::text FROM chain_read_v1.coins WHERE coin_type = $1 AND ${PRICE_TIP_READY}`;
assertChainReadThroughViews(SUPPLY_NOW_SQL);

/** The atoms there are of a coin that Blast launched, or null when the replica is more than half a minute behind the chain. */
export async function readSupplyNow(db: ReadableDatabase, coinType: string): Promise<string | null> {
  return (await db.read<{ supply: string | null }>(SUPPLY_NOW_SQL, [coinType])).rows[0]?.supply ?? null;
}
