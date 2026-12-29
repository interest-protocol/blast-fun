import { z } from "zod";

import { CursorError } from "./cursor.ts";
import { PAD_TRADE_CURSOR, padCandlesPath, padCoinPath, padTradesPath } from "./pads.ts";
import { CANDLE_INTERVALS, candleBucketStart, type CandleInterval } from "./venue-history.ts";

/**
 * What happened to an open coin since `after`, for the iPhone app: the coin, its new trades and its changed candles in one
 * answer. Every reader of a coin shares the same three reads of blast-infra, whatever its `after`; only the cut differs.
 */
const CANDLES = 60;
const TRADES = 50;
export const PAD_LIVE_QUERY = ["interval", "after"] as const;
/** How long the app waits between two reads, and how long one is shared: from a second to the shared cache's ten. */
export const PAD_READ_MS = Object.freeze({ min: 1_000, max: 10_000, coin: 1_000, list: 5_000 });

const NO_TRADE = "0-0-0";
const interval = z.enum(CANDLE_INTERVALS);
const position = z.string().regex(/^[0-9-]{5,60}_[0-9]{1,16}$/);

/** The newest trade and the start of the newest candle the reader holds. */
type Position = Readonly<{ trade: string; candleMs: number }>;
export type PadLiveRequest = Readonly<{ interval: CandleInterval; after: Position | null }>;

const coinPage = z.object({ coin: z.record(z.string(), z.unknown()) });
const candlePage = z.object({ candles: z.array(z.looseObject({ bucket_start: z.number().int().nonnegative() })) });
const tradePage = z.object({ trades: z.array(z.looseObject({ cursor: z.string().regex(PAD_TRADE_CURSOR) })), next_before: z.string().nullable() });

export function padLiveRequest(values: ReadonlyMap<string, string>): PadLiveRequest {
  const asked = interval.safeParse(values.get("interval"));
  if (!asked.success) throw new CursorError(`interval must be one of ${CANDLE_INTERVALS.join(", ")}`);
  const after = values.get("after");
  if (after === undefined) return { interval: asked.data, after: null };
  const [trade, candleMs] = after.split("_");
  if (!position.safeParse(after).success || !PAD_TRADE_CURSOR.test(trade)) throw new CursorError("after must be the last answer's newest");
  return { interval: asked.data, after: { trade, candleMs: Number(candleMs) } };
}

/** The coin's, its candles' and its trades' reads, in that order. */
export function padLivePaths(launchId: string, request: PadLiveRequest): readonly [string, string, string] {
  return [
    padCoinPath(launchId),
    padCandlesPath(launchId, { interval: request.interval, limit: CANDLES }),
    padTradesPath(launchId, new Map([["limit", String(TRADES)]])),
  ];
}

/** A trade's place on the chain: checkpoint, transaction, event and, for some, a fourth number. */
function compareTrades(left: string, right: string): number {
  const [a, b] = [left, right].map((cursor) => cursor.split("-").map(Number));
  for (let part = 0; part < Math.max(a.length, b.length); part++) {
    const difference = (a[part] ?? 0) - (b[part] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Throws when a body is not the page that was asked for. */
export function padLiveAnswer(request: PadLiveRequest, bodies: readonly [unknown, unknown, unknown], nextReadMs: number) {
  const { coin } = coinPage.parse(bodies[0]);
  const { candles } = candlePage.parse(bodies[1]);
  const { trades, next_before: older } = tradePage.parse(bodies[2]);
  const { after } = request;
  // The last candle the reader holds may have grown since, so it is always sent again.
  const from = after === null ? 0 : Math.max(0, candleBucketStart(request.interval, after.candleMs));
  const changed = candles.filter((candle) => candle.bucket_start >= from);
  const fresh = after === null ? trades : trades.filter((trade) => compareTrades(trade.cursor, after.trade) > 0);
  const missed = after !== null && (
    (fresh.length === trades.length && older !== null) || (candles.length === CANDLES && candles[0].bucket_start > from)
  );
  // An answer from a server that is behind must not take the reader back.
  const newest = { trade: fresh[0]?.cursor ?? after?.trade ?? NO_TRADE, candleMs: changed.at(-1)?.bucket_start ?? from };
  return {
    coin, interval: request.interval, candles: changed, trades: fresh,
    newest: `${newest.trade}_${newest.candleMs}`, gap: missed, next_read_ms: nextReadMs,
  };
}
export type PadLiveAnswer = ReturnType<typeof padLiveAnswer>;
