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
/** A coin's dollar price holds for five minutes, and its last change also changes the dollars of the candles it covers. */
const PRICE_MS = 5 * 60_000;
export const PAD_LIVE_QUERY = ["interval", "after"] as const;
/** How long the app waits between two reads, and how long one is shared: from a second to the shared cache's ten. */
export const PAD_READ_MS = Object.freeze({ min: 1_000, max: 10_000, coin: 1_000, list: 5_000 });

const NO_TRADE = "0-0-0";
const interval = z.enum(CANDLE_INTERVALS);
const position = z.string().regex(/^[0-9-]{5,60}_[0-9]{1,16}$/);

/** The newest trade and the start of the newest candle the reader holds. */
type Position = Readonly<{ trade: string; candleMs: number }>;
export type PadLiveRequest = Readonly<{ interval: CandleInterval; after: Position | null }>;

/** How far a page was read: Blast's own coins come from the market, the other pads' from a reader with a pace of its own. */
const checkpoint = z.number().int().nonnegative().nullable();
const read = { provenance: z.object({ checkpoint }), pads_checkpoint: checkpoint };
const coinPage = z.object({ ...read, coin: z.looseObject({ launch_id: z.string(), pad: z.string() }) });
const candlePage = z.object({ ...read, interval, candles: z.array(z.looseObject({ bucket_start: z.number().int().nonnegative() })) });
const tradePage = z.object({ ...read, trades: z.array(z.looseObject({ cursor: z.string().regex(PAD_TRADE_CURSOR), launch_id: z.string() })) });

export function padLiveRequest(values: ReadonlyMap<string, string>): PadLiveRequest {
  const asked = interval.safeParse(values.get("interval"));
  if (!asked.success) throw new CursorError(`interval must be one of ${CANDLE_INTERVALS.join(", ")}`);
  const after = values.get("after");
  if (after === undefined) return { interval: asked.data, after: null };
  const [trade, candleMs] = after.split("_");
  if (!position.safeParse(after).success || !PAD_TRADE_CURSOR.test(trade)) throw new CursorError("after must be the last answer's newest");
  return { interval: asked.data, after: { trade, candleMs: Number(candleMs) } };
}

/** One of the shared reads. `answers`: whether a body is the page that was asked for; another one is never kept. */
export type PadLiveRead = Readonly<{ path: string; answers: (body: unknown) => boolean }>;
/** The coin's, its candles' and its trades' reads, in that order. One trade more than is sent tells whether some are missing. */
export function padLiveReads(launchId: string, request: PadLiveRequest): readonly [PadLiveRead, PadLiveRead, PadLiveRead] {
  return [
    { path: padCoinPath(launchId), answers: (body) => coinPage.safeParse(body).data?.coin.launch_id === launchId },
    {
      path: padCandlesPath(launchId, { interval: request.interval, limit: CANDLES }),
      answers: (body) => {
        const page = candlePage.safeParse(body).data;
        return page?.interval === request.interval && page.candles.every(({ bucket_start: at }) => candleBucketStart(request.interval, at) === at);
      },
    },
    {
      path: padTradesPath(launchId, new Map([["limit", String(TRADES + 1)]])),
      answers: (body) => tradePage.safeParse(body).data?.trades.every((trade) => trade.launch_id === launchId) ?? false,
    },
  ];
}

/** A trade's place on the chain: checkpoint, transaction, event and, for some, a fourth number. */
function compareTrades(left: string, right: string): number {
  const [a, b] = [left, right].map((cursor) => cursor.split("-").map(BigInt));
  for (let part = 0; part < Math.max(a.length, b.length); part++) {
    const [one, other] = [a[part] ?? 0n, b[part] ?? 0n];
    if (one !== other) return one > other ? 1 : -1;
  }
  return 0;
}

/** Throws when a body is not the page that was asked for. */
export function padLiveAnswer(request: PadLiveRequest, bodies: readonly [unknown, unknown, unknown], nextReadMs: number) {
  const { coin, ...coinRead } = coinPage.parse(bodies[0]);
  const { candles, ...candlesRead } = candlePage.parse(bodies[1]);
  const { trades, ...tradesRead } = tradePage.parse(bodies[2]);
  const { after } = request;
  // The last candle the reader holds may have grown since, so it is always sent again.
  const from = after === null ? 0 : Math.max(0, candleBucketStart(request.interval, after.candleMs));
  const again = from - (from % PRICE_MS) - PRICE_MS;
  const changed = candles.filter((candle) => candle.bucket_start >= Math.min(from, again));
  const fresh = after === null ? trades : trades.filter((trade) => compareTrades(trade.cursor, after.trade) > 0);
  const missed = after !== null && (
    fresh.length > TRADES || (candles.length === CANDLES && candles[0].bucket_start > from)
  );
  // An answer from a server that is behind must not take the reader back.
  const newest = { trade: fresh[0]?.cursor ?? after?.trade ?? NO_TRADE, candleMs: Math.max(from, changed.at(-1)?.bucket_start ?? 0) };
  const reads = [coinRead, candlesRead, tradesRead].map((page) => coin.pad === "blast" ? page.provenance.checkpoint : page.pads_checkpoint);
  return {
    coin, interval: request.interval, candles: changed, trades: fresh.slice(0, TRADES),
    /** How far all three were read. A reader that holds a later one keeps what it has. */
    checkpoint: reads.some((checkpoint) => checkpoint === null) ? null : Math.min(...reads.map(Number)),
    newest: `${newest.trade}_${newest.candleMs}`, gap: missed, next_read_ms: nextReadMs,
  };
}
export type PadLiveAnswer = ReturnType<typeof padLiveAnswer>;
