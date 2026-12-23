import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { tradeAtLeastUsdSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { UNSOLD_LEFTOVER } from "@blast/server/modules/social/portfolio/trade-evidence.ts";

/**
 * The HOT flame: does this coin have attention **right now**?
 *
 * The badge used to be a client-side "top 3 of the lane by 24-hour volume",
 * so one big buy held the flame all day, exactly three rows always wore it,
 * and the lane's filters could move it to a row nobody could see. This read
 * answers the question the badge actually makes: in the last
 * `HOT_WINDOW_MS`, are enough separate wallets trading enough dollars, fast
 * enough, and faster than this coin's own hour?
 *
 * Every gate is absolute, so a lane can have no hot coin, one, or all of
 * them, and the flame means the same thing in every lane and at every hour.
 *
 * Counting rules, both anti-gaming (audit `audits/hot-ranking-2026-12-04.md`
 * §7):
 *
 * - **A counted trade is at least `HOT_TRADE_USD`.** The shared dust line
 *   (`TINY_TRADE_USD`) is a cent, so a 2-cent trade counts as a whole trade
 *   and its wallet as a whole buyer; a breadth farm then costs only wallets.
 *   This floor is the flame's own and leaves every other count and the
 *   Volume column alone. The dollars must also be **proven**: a trade whose
 *   USD is unknown counts for nothing here, because every gate but the pace
 *   is money or wallets.
 * - **A same-transaction round trip counts for nothing.** A wallet that buys
 *   and sells the same coin inside one transaction (the conservative "WT1"
 *   wash trade of arxiv:2609.10246, about 17 % of the trades in the
 *   launchpad that paper measures) has every row of that transaction
 *   dropped, on the `activity_digest` index. A round trip split across two
 *   transactions is **not** caught: a wallet that buys and sells minutes
 *   apart is also what a real trader looks like, so the audit chose the
 *   conservative definition. Closing that needs its own ruling.
 */

/** "Right now": the span the flame judges. */
export const HOT_WINDOW_MS = 300_000;
/** The coin's own baseline: its pace over the hour, which the recent span is measured against. */
export const HOT_BASE_WINDOW_MS = 3_600_000;
/** A trade under this many dollars is not counted as a trade, a buyer or heat volume (ours; `TINY_TRADE_USD` is a cent). */
export const HOT_TRADE_USD = 1;

/**
 * The flame's gates. The three floors are the documented `RELEVANCE_CAPS`
 * for the 5-minute window (`rank.ts`), where the score itself says more of
 * the same stops lifting a coin: a hot coin is one saturating its short
 * window, not one merely ahead of its lane.
 *
 * - `buyers`: `RELEVANCE_CAPS.breadth["5m"]`.
 * - `volumeUsd`: `RELEVANCE_CAPS.volume["5m"]`.
 * - `trades`: two per buyer at the buyer floor, under the `3 × breadth`
 *   cap `rankInputs` already puts on event counts.
 * - `accel`: the recent pace is at least twice the coin's own hour.
 * - `baseRatePerMinute`: the baseline's floor, so a quiet coin's first real
 *   flurry can be hot instead of dividing by nearly zero.
 * - `breadthRatio`: `3 × buyers / trades`, Hacker News' `contro-factor` as
 *   a gate — it refuses the flame to trades that came from too few wallets
 *   (at most six trades per buyer).
 */
export const HOT_GATE = {
  buyers: 3,
  volumeUsd: 330,
  trades: 6,
  accel: 2,
  baseRatePerMinute: 0.2,
  breadthRatio: 0.5,
} as const;

/** One coin's heat inputs: its recent span, and its hour as the baseline. */
export type HeatCounts = Readonly<{
  /** Distinct wallets that bought in the recent span. */
  buyers: number;
  /** Counted trades, both sides, in the recent span. */
  trades: number;
  /** Priced dollars of those trades. */
  volumeUsd: number;
  /** Counted trades, both sides, over `HOT_BASE_WINDOW_MS` (the recent span included). */
  baseTrades: number;
}>;

const NO_HEAT: HeatCounts = Object.freeze({ buyers: 0, trades: 0, volumeUsd: 0, baseTrades: 0 });

/** Trades per minute in the recent span. */
export const hotRate = (counts: HeatCounts) => counts.trades / (HOT_WINDOW_MS / 60_000);
/** The coin's own pace per minute over the baseline window, floored so a quiet coin can still flare. */
export const hotBaseRate = (counts: HeatCounts) =>
  Math.max(counts.baseTrades / (HOT_BASE_WINDOW_MS / 60_000), HOT_GATE.baseRatePerMinute);

/** How many times the coin's recent pace beats its own baseline. */
export const hotAccel = (counts: HeatCounts) => hotRate(counts) / hotBaseRate(counts);

/** Whether the flame shows: every gate in `HOT_GATE`, all of them absolute. */
export function isHot(counts: HeatCounts): boolean {
  return counts.buyers >= HOT_GATE.buyers
    && counts.volumeUsd >= HOT_GATE.volumeUsd
    && counts.trades >= HOT_GATE.trades
    && hotAccel(counts) >= HOT_GATE.accel
    && 3 * counts.buyers / Math.max(counts.trades, 1) >= HOT_GATE.breadthRatio;
}

type HeatRow = Readonly<{ coin_type: string; buyers: number; trades: number; volume_usd: string | null; base_trades: number }>;

/**
 * $1 coin types, $2 the chain clock, $3 the market pipeline's checkpoint, $4
 * the visible trade kinds: per coin, the recent span's buyers, trades and
 * priced dollars, and the baseline window's trades.
 *
 * One pass of `activity_coin (coin_type, timestamp_ms DESC)` over the
 * baseline window. `round_trip` lists the (coin, transaction, wallet) triples
 * that both bought and sold, and the anti-join drops their rows.
 *
 * Order matters in two places:
 *
 * - `round_trip` reads the window **before** the size floor. A wallet that
 *   buys $50 and sells 50 cents in one transaction is still a round trip;
 *   finding them after the floor would lose the sell and let the buy count.
 * - A row counts only when its dollars are **proven** at or over
 *   `HOT_TRADE_USD` (`counts`). `NOT tradeUnderUsdSql` would keep a trade
 *   whose USD is unknown, which then lifts `buyers` and `trades` while adding
 *   nothing to `volume_usd` — a flame on money nobody showed.
 * - The sum reads the same measure as that test (`tradeUsdSql`), so a row
 *   counted for its size brings the dollars it was counted for. Summing
 *   `usd_value` would leave a USDC trade proven by its atoms contributing
 *   nothing, since that column comes from a quote feed and can be NULL.
 *
 * `ReadableDatabase` admits `SELECT` statements only, so the `WITH` chain is
 * wrapped as a derived table (as `MARKET_TRADES_SQL` is).
 */
const HEAT_SQL = `SELECT heat.* FROM (
  WITH heat_window AS (
    SELECT a.coin_type, a.actor, a.digest, a.kind,
      ${tradeUsdSql("a")} AS usd,
      a.timestamp_ms > $2::bigint - ${HOT_WINDOW_MS} AS recent,
      ${tradeAtLeastUsdSql("a", `${HOT_TRADE_USD}::numeric`)} AS counts
    FROM chain_read_v1.activity a
    WHERE a.coin_type = ANY($1::text[])
      AND a.timestamp_ms > $2::bigint - ${HOT_BASE_WINDOW_MS} AND a.timestamp_ms <= $2::bigint
      AND a.kind = ANY($4::text[]) AND a.checkpoint <= $3::bigint AND NOT ${UNSOLD_LEFTOVER}
  ),
  round_trip AS (
    SELECT w.coin_type, w.digest, w.actor FROM heat_window w
    GROUP BY w.coin_type, w.digest, w.actor
    HAVING count(*) FILTER (WHERE w.kind = 'trade_buy') > 0 AND count(*) FILTER (WHERE w.kind = 'trade_sell') > 0
  )
  SELECT h.coin_type,
    count(DISTINCT h.actor) FILTER (WHERE h.recent AND h.kind = 'trade_buy')::int AS buyers,
    count(*) FILTER (WHERE h.recent)::int AS trades,
    sum(h.usd) FILTER (WHERE h.recent)::text AS volume_usd,
    count(*)::int AS base_trades
  FROM heat_window h
  LEFT JOIN round_trip r ON r.coin_type = h.coin_type AND r.digest = h.digest AND r.actor = h.actor
  WHERE r.digest IS NULL AND h.counts
  GROUP BY h.coin_type
) heat`;
assertChainReadThroughViews(HEAT_SQL);

/**
 * Each coin's heat counts, by coin type; a coin with no counted trade in the
 * hour is absent, and `heatOf` reads that as cold.
 *
 * `read.kinds` are the read's visible kinds: with neither trade kind among
 * them nothing is hot and the query is skipped.
 */
export async function readAppHomeHeat(
  db: ReadableDatabase,
  coinTypes: readonly string[],
  read: Readonly<{ clockMs: number; marketCheckpoint: number; kinds: readonly string[] }>,
): Promise<ReadonlyMap<string, HeatCounts>> {
  const tradeKinds = read.kinds.filter((kind) => kind === "trade_buy" || kind === "trade_sell");
  const coins = [...new Set(coinTypes)];
  if (coins.length === 0 || tradeKinds.length === 0) return new Map();
  const { rows } = await db.read<HeatRow>(HEAT_SQL, [coins, read.clockMs, read.marketCheckpoint, tradeKinds]);
  return new Map(rows.map((row) => [row.coin_type, {
    buyers: row.buyers, trades: row.trades, baseTrades: row.base_trades,
    volumeUsd: Math.max(0, Number(row.volume_usd ?? 0)) || 0,
  }]));
}

/** One coin's counts from the heat read; a coin the read did not return traded nothing countable. */
export const heatOf = (heat: ReadonlyMap<string, HeatCounts>, coinType: string): HeatCounts => heat.get(coinType) ?? NO_HEAT;
