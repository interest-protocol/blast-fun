import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { liquidityUsdOf } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";
import type { TrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import type { FactsRow, HomeReadContext } from "./coins.ts";
import { usdOfSides } from "./fdv.ts";
import type { HomeBounds } from "./sql.ts";

type ReserveRow = Readonly<{
  coin_type: string;
  coin_reserve: string | null;
  quote_reserve: string | null;
  reserves_as_of_ms: string | null;
  quote_usd: string | null;
  quote_as_of_ms: string | null;
  /** The coin's newest price, when the reserves may be newer than the row's own price. */
  coin_usd?: string | null;
  coin_as_of_ms?: string | null;
}>;

/** Ours: liquidity is one figure of a row, so a slow read leaves it out and never holds the page. */
const LIQUIDITY_BUDGET_MS = 1_000;

/** Display the last observation with its timestamp. Pool prices are event-driven, not a heartbeat. */
export function observedHomePrice(price: string | null, asOfMs: string | null, nowMs: number): Readonly<{ price: string; asOfMs: number }> | null {
  if (price === null || asOfMs === null) return null;
  const at = Number(asOfMs);
  return Number.isFinite(at) && at > 0 && at <= nowMs && /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(price) ? { price, asOfMs: at } : null;
}

/** What a coin's liquidity needs of its row. */
type PricedCoin = Pick<HomeCoin, "price_usd" | "price_as_of_ms" | "decimals"> & Readonly<{ quote: Pick<HomeCoin["quote"], "decimals"> }>;

export function liquidityOf(coin: PricedCoin & { pool_key?: string | null }, row: ReserveRow, endMs: number): AppHomeCoin["pool_liquidity"] {
  if (!coin.pool_key || !MIGRATOR_POOL_KEY.test(coin.pool_key) || row.reserves_as_of_ms === null) return undefined;
  const reservesAt = Number(row.reserves_as_of_ms);
  if (!Number.isSafeInteger(reservesAt) || reservesAt <= 0 || reservesAt > endMs) return undefined;
  const quote = observedHomePrice(row.quote_usd, row.quote_as_of_ms, endMs);
  const own = observedHomePrice(coin.price_usd, coin.price_as_of_ms === null ? null : String(coin.price_as_of_ms), endMs);
  const read = observedHomePrice(row.coin_usd ?? null, row.coin_as_of_ms ?? null, endMs);
  const newest = own && read ? (read.asOfMs > own.asOfMs ? read : own) : own ?? read;
  const usd = usdOfSides([
    [row.coin_reserve, newest?.price ?? null, coin.decimals],
    [row.quote_reserve, quote?.price ?? null, coin.quote.decimals],
  ], "exact");
  return usd === null ? undefined : { chain: "sui", pool_key: coin.pool_key, usd, reserves_as_of_ms: reservesAt };
}

// One optional indexed read for the requested markets. A pool id alone is ambiguous across venues.
const RESERVES_SQL = `
SELECT requested.coin_type, r.coin_reserve::text, r.quote_reserve::text, r.timestamp_ms::text AS reserves_as_of_ms,
  trim_scale(q.usd_price)::text AS quote_usd, q.as_of_ms::text AS quote_as_of_ms,
  trim_scale(c.usd_price)::text AS coin_usd, c.as_of_ms::text AS coin_as_of_ms
FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS requested(coin_type, pool_id, venue, quote_type)
LEFT JOIN chain_read_v1.pool_reserves r ON r.coin_type = requested.coin_type AND r.pool_id = requested.pool_id
  AND r.venue = requested.venue AND r.quote_type = requested.quote_type
  AND r.checkpoint <= $5::bigint AND r.timestamp_ms <= $6::bigint
LEFT JOIN ${displayPriceOf("requested.quote_type")} q ON TRUE
LEFT JOIN ${displayPriceOf("requested.coin_type", "r.pool_id IS NOT NULL")} c ON TRUE`;
assertChainReadThroughViews(RESERVES_SQL);

/** The tracked pools' own balances, for the pools blast-infra keeps no reserves of: the 10 s pool read every market reader shares. */
export function readTrackedLiquidity(facts: readonly Pick<FactsRow, "tracked_pool_only">[], read: HomeReadContext["trackedPoolMarket"]) {
  if (!read || !facts.some((row) => row.tracked_pool_only)) return undefined;
  return optionalWithinBudget("tracked_pool_liquidity", () => read(), LIQUIDITY_BUDGET_MS, {});
}

/** The coin's tracked pool, only while it is the pool the row trades in. */
export function trackedLiquidityOf(market: TrackedPoolMarket | undefined, poolKey: string | null | undefined): AppHomeCoin["pool_liquidity"] {
  const pool = market?.liquidity;
  return pool && pool.poolKey === poolKey ? { chain: "sui", pool_key: pool.poolKey, usd: pool.usd, reserves_as_of_ms: pool.asOfMs } : undefined;
}

const onCurve = (row: FactsRow) => row.curve_lifecycle === "live" || row.curve_lifecycle === "migration_ready";

/**
 * What buyers have paid into a curve and not taken out, in dollars at the quote's price in the same read. Its virtual
 * reserve only sets the price: nobody can sell into it.
 */
export function curveLiquidityOf(facts: FactsRow | undefined, endMs: number) {
  const quote = facts && observedHomePrice(facts.quote_price_usd, facts.quote_price_as_of_ms ?? null, endMs);
  const usd = quote ? usdOfSides([[facts.quote_reserve, quote.price, facts.quote_decimals]]) : null;
  return usd === null ? undefined : { usd };
}

type LiquidityBounds = Readonly<{ marketCheckpoint: number; marketClockMs: number }>;

const poolsOf = (facts: readonly FactsRow[]) => facts.filter((row) => row.lifecycle === "migrated" && row.pool_id !== null
  && (!row.launch_id || row.curve_lifecycle == null || row.curve_lifecycle === "migrated")
  && MIGRATOR_POOL_KEY.test(`${row.venue}:${row.pool_id}`));

/** The reserves blast-infra keeps, by coin. */
async function readReserves(db: ReadableDatabase, pools: readonly FactsRow[], { marketCheckpoint, marketClockMs }: LiquidityBounds): Promise<ReadonlyMap<string, ReserveRow>> {
  if (pools.length === 0) return new Map();
  const { rows } = await db.read<ReserveRow>(RESERVES_SQL, [
    pools.map((c) => c.coin_type), pools.map((c) => c.pool_id), pools.map((c) => c.venue),
    pools.map((c) => c.quote_type), marketCheckpoint, marketClockMs,
  ]);
  return new Map(rows.map((row) => [row.coin_type, row]));
}

/**
 * Each coin's real money, never a virtual reserve: a pool's indexed reserves, else its tracked pool's; a filling
 * curve's paid-in quote. An unknown pool, or a side without a price, adds nothing.
 */
function liquidityFields(pools: readonly FactsRow[], curves: readonly FactsRow[], reserves: ReadonlyMap<string, ReserveRow> | undefined, tracked: Awaited<ReturnType<typeof readTrackedLiquidity>>, endMs: number) {
  const keys = new Map(pools.map((row) => [row.coin_type, `${row.venue}:${row.pool_id}`]));
  const filling = new Map(curves.map((row) => [row.coin_type, row]));
  return (coin: PricedCoin & Pick<HomeCoin, "coin_type">): Pick<HomeCoin, "pool_liquidity" | "curve_liquidity"> => {
    if (filling.has(coin.coin_type)) {
      const curve = curveLiquidityOf(filling.get(coin.coin_type), endMs);
      return curve ? { curve_liquidity: curve } : {};
    }
    const row = reserves?.get(coin.coin_type);
    const poolKey = keys.get(coin.coin_type) ?? null;
    const pool = (row && liquidityOf({ ...coin, pool_key: poolKey }, row, endMs)) ?? trackedLiquidityOf(tracked?.[coin.coin_type], poolKey);
    return pool ? { pool_liquidity: pool } : {};
  };
}

/** A page's rows with their liquidity. A slow read leaves it out. */
export async function readCoinLiquidity(
  db: ReadableDatabase, facts: readonly FactsRow[], { marketCheckpoint, marketClockMs }: Pick<HomeBounds, "marketCheckpoint" | "marketClockMs">,
  { trackedPoolMarket, includeCurveLiquidity }: Pick<HomeReadContext, "trackedPoolMarket" | "includeCurveLiquidity">,
) {
  const pools = poolsOf(facts);
  const curves = includeCurveLiquidity ? facts.filter(onCurve) : [];
  if (marketClockMs === undefined || !(pools.length + curves.length)) return undefined;
  const [reserves, tracked] = await Promise.all([
    pools.length === 0 ? undefined : optionalWithinBudget("coin_liquidity", () => readReserves(db, pools, { marketCheckpoint, marketClockMs }), LIQUIDITY_BUDGET_MS, undefined),
    readTrackedLiquidity(pools, trackedPoolMarket),
  ]);
  const fields = liquidityFields(pools, curves, reserves, tracked, marketClockMs);
  return (coin: HomeCoin): HomeCoin => ({ ...coin, ...fields(coin) });
}

const dollarsBy = (facts: readonly FactsRow[], fields: ReturnType<typeof liquidityFields>): ReadonlyMap<string, number> => new Map(facts.flatMap((row) => {
  const usd = liquidityUsdOf(fields({
    coin_type: row.coin_type, price_usd: row.price_usd, price_as_of_ms: row.price_as_of_ms === null ? null : Number(row.price_as_of_ms),
    decimals: row.sale_decimals, quote: { decimals: row.quote_decimals },
  }));
  return usd === null ? [] : [[row.coin_type, usd] as const];
}));

/** The filling curves' liquidity as their rows show it, in dollars by coin, for a lane filter. It is all in their facts. */
export const curveLiquidityUsd = (facts: readonly FactsRow[], { marketClockMs }: Pick<HomeBounds, "marketClockMs">): ReadonlyMap<string, number> =>
  marketClockMs === undefined ? new Map() : dollarsBy(facts, liquidityFields([], facts.filter(onCurve), undefined, undefined, marketClockMs));

/** The graduated coins' liquidity as their rows show it. A read that fails is the filter's failure, never coins left out as if they had none. */
export async function readPoolLiquidityUsd(
  db: ReadableDatabase, facts: readonly FactsRow[], { marketCheckpoint, marketClockMs }: Pick<HomeBounds, "marketCheckpoint" | "marketClockMs">,
  { trackedPoolMarket }: Pick<HomeReadContext, "trackedPoolMarket">,
): Promise<ReadonlyMap<string, number>> {
  if (marketClockMs === undefined) return new Map();
  const pools = poolsOf(facts);
  const [reserves, tracked] = await Promise.all([
    readReserves(db, pools, { marketCheckpoint, marketClockMs }),
    pools.some((row) => row.tracked_pool_only) ? trackedPoolMarket?.() : undefined,
  ]);
  return dollarsBy(facts, liquidityFields(pools, [], reserves, tracked, marketClockMs));
}
