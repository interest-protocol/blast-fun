import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { walletIntervalSchema, walletLaunchesSchema } from "@blast/core/modules/social/contracts/wallet-research.ts";
import { PUBLIC_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { TEST_SUI_COIN_TYPES_SQL } from "../read-model/blast-launch-coins.ts";
import { createReadCache, SHARED_READ_TTL_MS } from "../read-cache.ts";
import { walletInterval } from "./pnl-period.ts";

async function launches(db: ReadableDatabase, address: string) {
  const { rows } = await db.read(`SELECT coin_type, symbol, role, stamp::text AS at_ms FROM (
    SELECT c.coin_type, coalesce(c.symbol, split_part(c.coin_type, '::', 3)) AS symbol,
      'launcher' AS role, lp.created_at_ms AS stamp
    FROM chain_read_v1.coins c JOIN chain_read_v1.pools lp ON lp.coin_type=c.coin_type AND lp.venue='blast_curve'
    WHERE c.launcher=$1 AND c.coin_type NOT IN (${TEST_SUI_COIN_TYPES_SQL}) AND lp.quote_type NOT IN (${TEST_SUI_COIN_TYPES_SQL})
      AND NOT EXISTS (SELECT FROM chain_read_v1.presales s WHERE s.sale_token=c.coin_type)
    UNION ALL
    SELECT p.sale_token, coalesce(p.sale_symbol, split_part(p.sale_token, '::', 3)), 'presale_creator', p.start_ms
    FROM ${PUBLIC_PRESALES} p WHERE p.creator=$1
      AND p.sale_token NOT IN (${TEST_SUI_COIN_TYPES_SQL}) AND coalesce(p.quote_type NOT IN (${TEST_SUI_COIN_TYPES_SQL}), true)
  ) origins ORDER BY stamp DESC NULLS LAST, coin_type LIMIT 51`, [address]);
  return walletLaunchesSchema.parse({ address, launches: rows.slice(0, 50), more: rows.length > 50 });
}

/** Explicit requests only. No account lookup, fullnode, or owner portfolio reads. */
export function walletResearch(chain: () => ReadableDatabase, now: () => number) {
  const cache = createReadCache<unknown>(SHARED_READ_TTL_MS, 128);
  return (address: string, params: URLSearchParams) => {
    const view = params.get("research");
    if (params.size !== 1 || (view !== "launches" && view !== "1w" && view !== "1m")) {
      throw new SocialRouteError("invalid_parameter", { extra: { parameter: "research" } });
    }
    return cache.read(address + "." + view, async () => view === "launches" ? launches(chain(), address)
      : walletIntervalSchema.parse(await walletInterval(chain(), address, view, now())));
  };
}
