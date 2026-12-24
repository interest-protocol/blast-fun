import { POOL_SIDES_READS_DEFAULT } from "./pool-side-limits.ts";
import { addExact, compareExact, exactAtoms, exactDecimal, fixedExact, multiplyExact, subtractExact, ZERO_EXACT, type Exact } from "@blast/core/lib/exact-amount.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { volumeWindowStartMs, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { poolDetails, poolKeysOf } from "@blast/server/config/exact-pool.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { BudgetLapsed, optionalSource, withinBudget } from "@blast/server/modules/social/optional-source.ts";
import { LRUCache } from "lru-cache";

import { HOLDER_HEALTH_BUDGET_MS, HOLDER_HEALTH_COLD_BUDGET_MS, HOLDER_HEALTH_HOLD_COINS, HOLDER_HEALTH_HOLD_MS } from "./trader-stats.ts";

/** Every tracked pool a coin trades in (its charted pool and any additional tape pool), with that pool's quote. */
const trackedPools = fromCatalog(() => poolDetails().flatMap((coin) =>
  poolKeysOf(coin).map((poolKey) => ({ coinType: coin.coinType, poolKey, quoteType: coin.quote.coinType }))));

/** The curated quotes' decimals (`poolDetails`, as Home's tracked sources read them), for a quote the indexer has no metadata for. */
const curatedQuoteDecimals = fromCatalog(() => new Map<string, number>(poolDetails().map((coin) => [coin.quote.coinType, coin.quote.decimals])));

/**
 * Each pool of the page's coins with its quote and that quote's display price, and the quote atoms bought and sold
 * in it in the window, from blast-infra's per-pool minutes (`chain_read_v1.pool_activity_sides`, blast-infra #330):
 * bought is `bought_quote`, sold is `volume_quote - bought_quote`. A coin's pools are every pool blast-infra
 * registered for it (a curve and, once graduated, its DEX pool) and its tracked pools the registry does not hold. The minutes are a ring of
 * slots an idle pool keeps, so the window is always cut by `minute`: from its first whole minute ($5) to the chain
 * clock ($6), as blast-infra's own windows count. `written` says whether blast-infra has written the pool at all,
 * so a pool it does not count reads as unknown, never as a quiet zero.
 *
 * Set-based, so it stays cheap at a full page (about 250 pools, 1,441 minutes each): one aggregate over every pool's
 * minutes, which visits each heap page once (a per-pool aggregate revisited a page for every pool on it), and one
 * metadata and price probe per distinct quote, not per pool. The materialized steps keep the plan's estimate small:
 * the per-pool form's estimate passed `jit_above_cost`, and compiling it took longer than the read.
 *
 * The outer SELECT keeps the CTEs within a statement accepted by ReadableDatabase.
 * $1 coin types; $2, $3, $4 the tracked pools' coin types, pool keys and quote types.
 */
const POOL_SIDES_SQL = `SELECT sides.* FROM (
  WITH p AS MATERIALIZED (
    SELECT lp.coin_type, lp.pool_key, lp.quote_type FROM chain_read_v1.pools lp WHERE lp.coin_type = ANY($1::text[])
    UNION ALL
    SELECT t.coin_type, t.pool_key, t.quote_type FROM unnest($2::text[], $3::text[], $4::text[]) AS t(coin_type, pool_key, quote_type)
    WHERE NOT EXISTS (SELECT 1 FROM chain_read_v1.pools rp WHERE rp.pool_key = t.pool_key)
  ), s AS MATERIALIZED (
    SELECT a.pool_key, sum(a.bought_quote) AS bought, sum(a.volume_quote) AS volume
    FROM chain_read_v1.pool_activity_sides a
    WHERE a.pool_key = ANY(ARRAY(SELECT DISTINCT p.pool_key FROM p)) AND a.minute >= $5::bigint AND a.minute <= $6::bigint
    GROUP BY a.pool_key
  ), q AS MATERIALIZED (
    SELECT qt.quote_type, m.decimals, qp.usd_price
    FROM (SELECT DISTINCT p.quote_type FROM p) qt
    LEFT JOIN LATERAL (SELECT cm.decimals FROM chain_read_v1.coin_metadata cm WHERE cm.coin_type = qt.quote_type LIMIT 1) m ON TRUE
    LEFT JOIN ${displayPriceOf("qt.quote_type")} qp ON TRUE
  )
  SELECT p.coin_type, p.pool_key, p.quote_type, q.decimals::int AS quote_decimals,
    trim_scale(q.usd_price)::text AS quote_usd,
    s.pool_key IS NOT NULL OR EXISTS (SELECT 1 FROM chain_read_v1.pool_activity_sides w WHERE w.pool_key = p.pool_key) AS written,
    coalesce(s.bought, 0)::text AS buy_quote, coalesce(s.volume - s.bought, 0)::text AS sell_quote
  FROM p
  LEFT JOIN s ON s.pool_key = p.pool_key
  LEFT JOIN q ON q.quote_type = p.quote_type
) sides`;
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
/** The same wait for a page with a coin no recent sides read answered for, as the holder health has. */
export const POOL_SIDES_COLD_BUDGET_MS = HOLDER_HEALTH_COLD_BUDGET_MS;
/**
 * Ours: the database cancels the read here. Well past the budget: a full 24 h page reads about 360,000 minutes
 * (about 0.45 s on a local copy at that size), so the read rarely answers its own page; it lands after and fills
 * the hold for the next page. 2 s still ends a read stuck behind a busy replica.
 */
export const POOL_SIDES_STATEMENT_TIMEOUT_MS = 2_000;

const SOURCE = "home_pool_sides";

/** A coin's net and the time it was counted to. */
export type CoinNet = Readonly<{ netUsd: string | null; asOfMs: number }>;

/** Each coin's last good net per window, for a page whose pool sides read missed its budget. */
export type PoolNetHold = Readonly<{
  /**
   * Starts `read` only if its window and coin set have no active read and the process has room.
   * A read occupies its slot from before checkout until it settles, even if its page stops waiting.
   */
  startRead(window: HomeTrendingWindow, coinTypes: readonly string[], read: () => Promise<PoolNets>): Promise<PoolNets> | undefined;
  remember(window: HomeTrendingWindow, nets: PoolNets, asOfMs: number): void;
  /** Whether a read answered for every one of the coins within the hold's time, a coin with no net (no written pool, an unpriced quote) included. */
  answered(window: HomeTrendingWindow, coinTypes: readonly string[]): boolean;
  /** The held nets counted to `toMs` or before: a newer one (a later page's) stays held but is not this page's. */
  held(window: HomeTrendingWindow, coinTypes: readonly string[], toMs: number): ReadonlyMap<string, CoinNet>;
}>;

/**
 * Like the holder health's hold (#496): a coin's last good net per window stands in for
 * `HOLDER_HEALTH_HOLD_MS` (30 s) when a page's read misses; the web's own hold and the live frames correct it after.
 * Only a known net is held: an unknown one never replaces it.
 */
export function createPoolNetHold({ maxReads = POOL_SIDES_READS_DEFAULT, now = Date.now }: Readonly<{ maxReads?: number; now?: () => number }> = {}): PoolNetHold {
  // One entry per coin for each window this read serves: 5m, 1h, 6h and 24h (1m takes its net per trade, `coins.ts`).
  const nets = new LRUCache<string, CoinNet>({ max: 4 * HOLDER_HEALTH_HOLD_COINS, ttl: HOLDER_HEALTH_HOLD_MS, perf: { now } });
  const key = (window: HomeTrendingWindow, coinType: string) => `${window} ${coinType}`;
  const answered = new LRUCache<string, true>({ max: 4 * HOLDER_HEALTH_HOLD_COINS, ttl: HOLDER_HEALTH_HOLD_MS, perf: { now } });
  const reading = new Set<string>();
  return {
    startRead(window, coinTypes, read) {
      const running = `${window} ${[...coinTypes].sort().join(" ")}`;
      if (reading.size >= maxReads || reading.has(running)) return undefined;
      reading.add(running);
      return Promise.resolve().then(read).then((read) => {
        for (const coinType of coinTypes) answered.set(key(window, coinType), true);
        return read;
      }).finally(() => reading.delete(running));
    },
    answered: (window, coinTypes) => coinTypes.every((coinType) => answered.has(key(window, coinType))),
    remember(window, read, asOfMs) {
      for (const [coinType, netUsd] of read) {
        if (netUsd === null) continue;
        // Reads land out of order: an older count never replaces a newer one.
        const prior = nets.get(key(window, coinType));
        if (!prior || prior.asOfMs <= asOfMs) nets.set(key(window, coinType), { netUsd, asOfMs });
      }
    },
    held(window, coinTypes, toMs) {
      return new Map(coinTypes.flatMap((coinType) => {
        const held = nets.get(key(window, coinType));
        return held && held.asOfMs <= toMs ? [[coinType, held] as const] : [];
      }));
    },
  };
}

/**
 * The page's nets: `answered` when this page's read landed within `budgetMs` (a coin it left out has no written
 * pool), else each coin's held net (a coin with none is unknown). An admitted read can wait for a connection past
 * the page budget and fill the hold when it lands. A duplicate read or a full process serves the hold immediately
 * (`busy`), with no new replica work.
 */
export async function poolNetsWithin(
  hold: PoolNetHold | undefined,
  window: HomeTrendingWindow,
  coinTypes: readonly string[],
  toMs: number,
  read: () => Promise<PoolNets>,
  budgetMs: number,
  coldMs = budgetMs,
): Promise<Readonly<{ answered: boolean; nets: ReadonlyMap<string, CoinNet> }>> {
  const held = () => ({ answered: false, nets: hold?.held(window, coinTypes, toMs) ?? new Map<string, CoinNet>() });
  const reading = hold ? hold.startRead(window, coinTypes, read) : read();
  if (!reading) {
    observeMetric("social.source", { source: SOURCE, outcome: "busy" });
    return held();
  }
  const waitMs = !hold || hold.answered(window, coinTypes) ? budgetMs : coldMs;
  const fresh = await withinBudget(SOURCE, (lapsed) => optionalSource(SOURCE, async () => {
    try {
      const nets = await reading;
      hold?.remember(window, nets, toMs);
      return nets;
    } catch (error) {
      throw lapsed.aborted ? new BudgetLapsed(`${SOURCE}: failed after its budget lapsed`, { cause: error }) : error;
    }
  }, null), waitMs, null);
  if (fresh) return { answered: true, nets: new Map([...fresh].map(([coinType, netUsd]) => [coinType, { netUsd, asOfMs: toMs }])) };
  return held();
}

/** The page's trading coins' nets in `window`, counted to `toMs`: one statement. */
export async function readPoolNets(db: ReadableDatabase, coinTypes: readonly string[], window: HomeTrendingWindow, toMs: number): Promise<PoolNets> {
  if (coinTypes.length === 0) return new Map();
  const asked = new Set(coinTypes);
  const tracked = trackedPools().filter((pool) => asked.has(pool.coinType));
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
  // One row per pool: a pool that reached the read twice (its quote type written two ways) counts once.
  const written = new Map<string, PoolSidesRow[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.written || seen.has(`${row.coin_type} ${row.pool_key}`)) continue;
    seen.add(`${row.coin_type} ${row.pool_key}`);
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
    byQuote.set(pool.quote_type, { net, decimals: pool.quote_decimals ?? curatedQuoteDecimals().get(pool.quote_type) ?? null, usd: pool.quote_usd });
  }
  let bought: Exact = ZERO_EXACT;
  let sold: Exact = ZERO_EXACT;
  for (const { net, decimals, usd } of byQuote.values()) {
    if (net === 0n) continue;
    const amount = exactAtoms(net < 0n ? -net : net, decimals);
    const price = exactDecimal(usd);
    // A price of 0 is no price: the net would read as a quiet zero.
    if (!amount || !price || price.n === 0n) return null;
    const dollars = multiplyExact(amount, price);
    if (net > 0n) bought = addExact(bought, dollars);
    else sold = addExact(sold, dollars);
  }
  // Rounded half away from zero, and never "-0.00".
  if (compareExact(bought, sold) >= 0) return fixedExact(subtractExact(bought, sold)!, 2);
  const text = fixedExact(subtractExact(sold, bought)!, 2);
  return text === "0.00" ? text : `-${text}`;
}
