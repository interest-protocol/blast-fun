import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AppHomeCoin, AppHomePastLine } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { HOME_PAST_POINTS } from "@blast/core/modules/social/contracts/home-schemas.ts";

/** An hour short of the day, so a board already in a browser holds the line when its coin turns quiet. */
const QUIET_SOON_MS = 23 * 60 * 60 * 1000;

/** One backward walk of the candles' `(pool_key, bucket_start)` key per pool, so a pool's age costs nothing. */
const PAST_LINES_SQL = `SELECT k.pool_key, c.bucket_start::text AS at_ms, c.close::text AS close
  FROM unnest((SELECT $1::text[])) AS k(pool_key)
  CROSS JOIN LATERAL (
    SELECT m.bucket_start, m.close FROM chain_read_v1.price_at_candles_1m m
    WHERE m.pool_key = k.pool_key AND m.close > 0
    ORDER BY m.bucket_start DESC LIMIT ${HOME_PAST_POINTS}
  ) c
  ORDER BY k.pool_key, c.bucket_start`;
assertChainReadThroughViews(PAST_LINES_SQL);

/** Each pool's last trading minutes as a line, by pool key. A pool nobody ever traded has none. */
export async function readPastLines(db: ReadableDatabase, poolKeys: readonly string[]): Promise<ReadonlyMap<string, AppHomePastLine>> {
  if (poolKeys.length === 0) return new Map();
  const { rows } = await db.read<{ pool_key: string; at_ms: string; close: string }>(PAST_LINES_SQL, [[...new Set(poolKeys)]]);
  return new Map([...Map.groupBy(rows, (row) => row.pool_key)].flatMap(([poolKey, minutes]) => {
    const last = Number(minutes[minutes.length - 1].close);
    const closes = minutes.map(({ close }) => Math.round(Number(close) / last * 10_000));
    // The contract carries safe integers; a line past them would fail the whole board.
    return closes.every(Number.isSafeInteger) ? [[poolKey, { from_ms: Number(minutes[0].at_ms), to_ms: Number(minutes[minutes.length - 1].at_ms), closes_bps: closes }] as const] : [];
  }));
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
 * The same for a Discover or by-ids row, whose window can be an hour: its own newest trade says nothing about the
 * day, so the pool's newest minute dates it. A filling curve's day read also calls it quiet over trades under a
 * cent, which that minute counts.
 */
export function discoverPastLineOf(lines: ReadonlyMap<string, AppHomePastLine> | null, poolKey: string | null, coin: Pick<HomeCoin, "venue" | "activity" | "spark">, clockMs: number): Pick<HomeCoin, "past_line"> {
  const countedMs = coin.activity.latest_ms ?? 0;
  const poolMs = lines?.get(poolKey ?? "")?.to_ms ?? 0;
  const isCurveDay = coin.venue === "blast_curve" && coin.activity.window === "24h";
  const last_trade_ms = isCurveDay ? countedMs : Math.max(countedMs, poolMs);
  return pastLineOf(lines, { pool_key: poolKey, last_trade_ms, spark: coin.spark }, clockMs);
}
