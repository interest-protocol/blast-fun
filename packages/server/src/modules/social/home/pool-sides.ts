import { addExact, compareExact, exactAtoms, exactDecimal, fixedExact, multiplyExact, subtractExact, ZERO_EXACT, type Exact } from "@blast/core/lib/exact-amount.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";

import { volumeWindowStartMs } from "./dex-volume.ts";
import { HOLDER_HEALTH_BUDGET_MS } from "./trader-stats.ts";

/** Every tracked pool a coin trades in (its charted pool and any additional tape pool), with that pool's quote. */
const TRACKED_POOLS = INDEXED_POOL_COINS.flatMap((coin) =>
  [coin.poolKey, ...("additionalTapePool" in coin ? [coin.additionalTapePool] : [])].map((poolKey) => ({ coinType: coin.coinType, poolKey, quoteType: coin.quote.coinType })));

/**
 * Each pool of the page's coins with its quote and that quote's display price, and the quote atoms bought and sold
 * in it in the window, from blast-infra's per-pool minutes (`chain_read_v1.pool_activity_sides`, blast-infra #330):
 * bought is `bought_quote`, sold is `volume_quote - bought_quote`. A coin's pools are every pool blast-infra
 * registered for it (a curve and, once graduated, its DEX pool) and its tracked pools. The minutes are a ring of
 * slots an idle pool keeps, so the window is always cut by `minute`: from its first whole minute ($5) to the chain
 * clock ($6), as blast-infra's own windows count. `written` says whether blast-infra has written the pool at all,
 * so a pool it does not count reads as unknown, never as a quiet zero.
 *
 * $1 coin types; $2, $3, $4 the tracked pools' coin types, pool keys and quote types. Each pool reads by its index.
 */
const POOL_SIDES_SQL = `SELECT p.coin_type, p.pool_key, p.quote_type, q.decimals::int AS quote_decimals,
  trim_scale(qp.usd_price)::text AS quote_usd,
  EXISTS (SELECT 1 FROM chain_read_v1.pool_activity_sides w WHERE w.pool_key = p.pool_key) AS written,
  coalesce(s.bought, 0)::text AS buy_quote, coalesce(s.sold, 0)::text AS sell_quote
FROM (
  SELECT lp.coin_type, lp.pool_key, lp.quote_type FROM chain_read_v1.pools lp WHERE lp.coin_type = ANY($1::text[])
  UNION
  SELECT t.coin_type, t.pool_key, t.quote_type FROM unnest($2::text[], $3::text[], $4::text[]) AS t(coin_type, pool_key, quote_type)
) p
CROSS JOIN LATERAL (
  SELECT sum(a.bought_quote) AS bought, sum(a.volume_quote - a.bought_quote) AS sold
  FROM chain_read_v1.pool_activity_sides a
  WHERE a.pool_key = p.pool_key AND a.minute >= $5::bigint AND a.minute <= $6::bigint
) s
LEFT JOIN chain_read_v1.coin_metadata q ON q.coin_type = p.quote_type
LEFT JOIN ${displayPriceOf("p.quote_type")} qp ON TRUE`;
assertChainReadThroughViews(POOL_SIDES_SQL);

export type PoolSidesRow = Readonly<{
  coin_type: string;
  pool_key: string;
  quote_type: string;
  quote_decimals: number | null;
  quote_usd: string | null;
  written: boolean;
  /** Quote atoms bought in the window. */
  buy_quote: string;
  /** Quote atoms sold in the window. */
  sell_quote: string;
}>;

/**
 * Each coin's net in the window: dollars bought less dollars sold, to the cent. Null when a page coin's pools read
 * fine but a quote that moved has no price; absent when blast-infra has written none of its pools.
 */
export type PoolNets = ReadonlyMap<string, string | null>;

/**
 * Ours: how long a page waits for the pool sides. They run beside the holder health read, so its budget adds no
 * wait; past it the page's nets are unknown (the web holds its last net).
 */
export const POOL_SIDES_BUDGET_MS = HOLDER_HEALTH_BUDGET_MS;
/** Ours: the database cancels the read here, a little past the budget; its connection returns to the pool. */
export const POOL_SIDES_STATEMENT_TIMEOUT_MS = 600;

/** The page's trading coins' nets in `window`, counted to `toMs`: one statement. */
export async function readPoolNets(db: ReadableDatabase, coinTypes: readonly string[], window: HomeWindow, toMs: number): Promise<PoolNets> {
  if (coinTypes.length === 0) return new Map();
  const asked = new Set(coinTypes);
  const tracked = TRACKED_POOLS.filter((pool) => asked.has(pool.coinType));
  const { rows } = await db.read<PoolSidesRow>(POOL_SIDES_SQL, [
    [...asked], tracked.map((pool) => pool.coinType), tracked.map((pool) => pool.poolKey), tracked.map((pool) => pool.quoteType),
    volumeWindowStartMs(toMs, window), toMs,
  ]);
  return poolNetsUsd(rows);
}

const ATOMS = /^(0|[1-9][0-9]*)$/;

/**
 * The nets of `rows`, one per coin: every pool's bought less sold quote atoms, summed per quote, each quote's net
 * at its price. A pool blast-infra never wrote adds nothing; a coin with no written pool is left out.
 */
export function poolNetsUsd(rows: readonly PoolSidesRow[]): PoolNets {
  const written = new Map<string, PoolSidesRow[]>();
  for (const row of rows) {
    if (!row.written) continue;
    const pools = written.get(row.coin_type);
    if (pools) pools.push(row);
    else written.set(row.coin_type, [row]);
  }
  return new Map([...written].map(([coinType, pools]) => [coinType, netUsdOf(pools)]));
}

/** One coin's written pools as dollars bought less sold, or null when an amount is malformed or a quote that moved is unpriced. */
function netUsdOf(pools: readonly PoolSidesRow[]): string | null {
  const byQuote = new Map<string, { net: bigint; decimals: number | null; usd: string | null }>();
  for (const pool of pools) {
    if (!ATOMS.test(pool.buy_quote) || !ATOMS.test(pool.sell_quote)) return null;
    const prior = byQuote.get(pool.quote_type);
    const net = (prior?.net ?? 0n) + BigInt(pool.buy_quote) - BigInt(pool.sell_quote);
    byQuote.set(pool.quote_type, { net, decimals: pool.quote_decimals, usd: pool.quote_usd });
  }
  let bought: Exact = ZERO_EXACT;
  let sold: Exact = ZERO_EXACT;
  for (const { net, decimals, usd } of byQuote.values()) {
    if (net === 0n) continue;
    const amount = exactAtoms(net < 0n ? -net : net, decimals);
    const price = exactDecimal(usd);
    if (!amount || !price) return null;
    const dollars = multiplyExact(amount, price);
    if (net > 0n) bought = addExact(bought, dollars);
    else sold = addExact(sold, dollars);
  }
  // Rounded half away from zero, and never "-0.00".
  if (compareExact(bought, sold) >= 0) return fixedExact(subtractExact(bought, sold)!, 2);
  const text = fixedExact(subtractExact(sold, bought)!, 2);
  return text === "0.00" ? text : `-${text}`;
}
