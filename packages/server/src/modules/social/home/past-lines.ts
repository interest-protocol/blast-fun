import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AppHomeCoin, AppHomePastLine } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { HOME_PAST_POINTS } from "@blast/core/modules/social/contracts/home-schemas.ts";

/** An hour short of the day, so a board already in a browser holds the line when its coin turns quiet. */
const QUIET_SOON_MS = 23 * 60 * 60 * 1000;

/**
 * Each pool's newest minutes with a price, and its newest minute: one can close at zero, which dates a trade and draws
 * nothing. Both walk the candles' `(pool_key, bucket_start)` key backward, so a pool's age costs nothing.
 */
const PAST_LINES_SQL = `SELECT k.pool_key, c.bucket_start::text AS at_ms, c.close::text AS close
  FROM unnest((SELECT $1::text[])) AS k(pool_key)
  CROSS JOIN LATERAL (
    (SELECT m.bucket_start, m.close FROM chain_read_v1.price_at_candles_1m m
      WHERE m.pool_key = k.pool_key AND m.close > 0
      ORDER BY m.bucket_start DESC LIMIT ${HOME_PAST_POINTS})
    UNION
    (SELECT m.bucket_start, m.close FROM chain_read_v1.price_at_candles_1m m
      WHERE m.pool_key = k.pool_key
      ORDER BY m.bucket_start DESC LIMIT 1)
  ) c
  ORDER BY k.pool_key, c.bucket_start`;
assertChainReadThroughViews(PAST_LINES_SQL);

type PastMinute = Readonly<{ pool_key: string; at_ms: string; close: string }>;

/**
 * Each coin's last trading minutes as a line, by its first pool key. A coin comes with every pool it trades or traded
 * in: the line is the first one's that has prices, so a graduated coin nobody bought on its DEX keeps its curve's. Two
 * pools are never joined: a pool can open far from where its curve closed. A coin nobody ever traded has no line.
 */
export async function readPastLines(db: ReadableDatabase, coins: readonly (readonly string[])[]): Promise<ReadonlyMap<string, AppHomePastLine>> {
  const poolKeys = [...new Set(coins.flat())];
  if (poolKeys.length === 0) return new Map();
  const { rows } = await db.read<PastMinute>(PAST_LINES_SQL, [poolKeys]);
  const minutes = Map.groupBy(rows, (row) => row.pool_key);
  return new Map(coins.flatMap((keys) => {
    const line = lineOf(keys.map((key) => minutes.get(key) ?? []));
    return line ? [[keys[0], line] as const] : [];
  }));
}

function lineOf(pools: readonly (readonly PastMinute[])[]): AppHomePastLine | null {
  const drawn = pools.map((minutes) => minutes.filter(({ close }) => Number(close) > 0)).find((minutes) => minutes.length > 0);
  if (!drawn) return null;
  const last = Number(drawn[drawn.length - 1].close);
  const closes = drawn.map(({ close }) => Math.round(Number(close) / last * 10_000));
  // The contract carries safe integers; a line past them would fail the whole board.
  if (!closes.every(Number.isSafeInteger)) return null;
  return { from_ms: Number(drawn[0].at_ms), to_ms: Math.max(...pools.flat().map(({ at_ms }) => Number(at_ms))), closes_bps: closes };
}

/**
 * The row's past line where its day line cannot serve: nobody traded it for (nearly) a day, so its USD price only
 * follows its quote coin's, or the day holds under two points, too few to draw.
 */
export function pastLineOf(lines: ReadonlyMap<string, AppHomePastLine> | null, row: Pick<AppHomeCoin, "pool_key" | "last_trade_ms" | "spark">, clockMs: number): Pick<AppHomeCoin, "past_line"> {
  const line = lines?.get(row.pool_key ?? "");
  return line && ((row.last_trade_ms ?? 0) <= clockMs - QUIET_SOON_MS || row.spark.length < 2) ? { past_line: line } : {};
}

/**
 * The same for a Discover or by-ids row, whose window can be an hour: the newest trade it counted (`countedMs`) says
 * nothing about the day, so the line's own time dates the coin. A filling curve's day read also calls it quiet over
 * trades under a cent, which that time holds.
 */
export function discoverPastLineOf(
  lines: ReadonlyMap<string, AppHomePastLine> | null,
  poolKey: string | null,
  coin: Pick<HomeCoin, "venue" | "activity" | "spark">,
  countedMs: number,
  clockMs: number,
): Pick<HomeCoin, "past_line"> {
  const lineMs = lines?.get(poolKey ?? "")?.to_ms ?? 0;
  const isCurveDay = coin.venue === "blast_curve" && coin.activity.window === "24h";
  const last_trade_ms = isCurveDay ? countedMs : Math.max(countedMs, lineMs);
  return pastLineOf(lines, { pool_key: poolKey, last_trade_ms, spark: coin.spark }, clockMs);
}
