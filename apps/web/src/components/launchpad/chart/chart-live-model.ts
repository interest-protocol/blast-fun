import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";
import { parseOpeningRound, type OpeningRound } from "@blast/core/modules/launchpad-contract/activity.ts";
import { ContractViolation, parseCount } from "@blast/core/modules/launchpad-contract/decimal.ts";
import { EVENT_CURSOR, compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { deploymentMismatch, parseInfraProvenance, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";
import { CANDLE_INTERVALS, TRADE_PAGE, candleBucketStart, candleIntervalMs, comparePrices, sourceCandleInterval, parsePoolCandlePage, parsePoolTradesPage, type Candle, type CandleInterval, type NativeCandleInterval, type MigrationMarker, type PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";

import type { StreamChartPage } from "./chart-client.ts";
import { tradedAtPrice, type ChartCandle, type ChartRequest } from "./chart-model.ts";

/** Source progress expires independently of transport liveness or the age of the last swap. */
export function chartPriceRemaining(provenance: Provenance, now: number): number {
  const { checkpoint, timestampMs, lagMs } = provenance;
  if (checkpoint === null || timestampMs === null || lagMs === null) return 0;
  return WORKLOAD_ROUTES.market.maxLagMs - Math.max(lagMs, now - timestampMs);
}

type Envelope = Readonly<{ cursor: string; checkpoint: number; timestampMs: number; poolKey: string; provenance: Provenance }>;
/** `priceMissing`: the pool's newest trade has no price, as far as the stream knows, whatever this frame's. */
export type ChartFrame = Envelope & { historical?: true; priceMissing?: true } & (
  | Readonly<{ type: "trade"; trade: PoolTrade }>
  | Readonly<{ type: "candle_closed"; candle: Candle; interval: CandleInterval }>
  | Readonly<{ type: "lifecycle" }>
  | Readonly<{ type: "opening_round"; openingRound: OpeningRound }>
);

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ContractViolation("frame", "must be an object");
  return value as Record<string, unknown>;
}

function wireMarker(marker: MigrationMarker | null) {
  return marker && { cursor: marker.cursor, timestamp_ms: marker.timestampMs, curve_pool_key: marker.curvePoolKey, venue_pool_key: marker.venuePoolKey };
}

/** Validate the complete pool/deployment envelope before a browser can use a frame. */
export function parseChartFrame(value: unknown, poolKey: string, expected: ExpectedDeployment | null, migration: MigrationMarker | null): ChartFrame {
  const frame = record(value);
  if (typeof frame.cursor !== "string" || !EVENT_CURSOR.test(frame.cursor)) throw new ContractViolation("cursor", "must be a numeric cursor");
  const checkpoint = parseCount(frame.checkpoint, "checkpoint");
  const provenance = parseInfraProvenance(frame.provenance);
  if (BigInt(frame.cursor.split(":")[0]) !== BigInt(checkpoint) || provenance.checkpoint !== checkpoint || deploymentMismatch(provenance, expected)) {
    throw new ContractViolation("provenance", "must match this frame and deployment");
  }
  const timestampMs = parseCount(frame.timestamp_ms, "timestamp_ms");
  if (provenance.timestampMs !== timestampMs) throw new ContractViolation("timestamp_ms", "must match its committed checkpoint");
  const envelope = { cursor: frame.cursor, checkpoint, provenance, timestampMs, poolKey };
  if (frame.type === "trade") {
    const trade = parsePoolTradesPage(poolKey, { trades: [frame.trade] }).trades[0];
    if (BigInt(trade.cursor.split(":")[0]) !== BigInt(checkpoint) || trade.timestampMs !== timestampMs) {
      throw new ContractViolation("trade", "must belong to the frame's checkpoint");
    }
    if (!["pre_share_buy", "buy", "sell", "opening_round", "opening_round_fill", "swap"].includes(trade.kind)) {
      throw new ContractViolation("trade.kind", "must be an indexed trade kind");
    }
    return { ...envelope, type: "trade", trade };
  }
  if (frame.pool_key !== poolKey) throw new ContractViolation("pool_key", "must be the subscribed pool");
  if (frame.type === "lifecycle") return { ...envelope, type: "lifecycle" };
  if (frame.type === "opening_round") return { ...envelope, type: "opening_round", openingRound: parseOpeningRound(frame.opening_round, "opening_round") };
  if (frame.type !== "candle_closed" || !CANDLE_INTERVALS.includes(frame.interval as NativeCandleInterval) || frame.interval === "1s") {
    throw new ContractViolation("type", "must be a supported pool log frame");
  }
  const interval = frame.interval as NativeCandleInterval;
  const page = parsePoolCandlePage(poolKey, interval, { interval, candles: [frame.candle], migration: wireMarker(migration) });
  if (page.candles[0].bucketStart + candleIntervalMs(interval) > timestampMs) throw new ContractViolation("candle", "must be closed at this checkpoint");
  return { ...envelope, type: "candle_closed", interval, candle: page.candles[0] };
}

/** A missing anchor or discontinuity needs durable history, never an invented candle. */
export class ChartBackfillRequired extends Error {}

export function sameChartMigration(left: MigrationMarker, right: MigrationMarker | null): boolean {
  return right !== null && left.cursor === right.cursor && left.timestampMs === right.timestampMs && left.curvePoolKey === right.curvePoolKey && left.venuePoolKey === right.venuePoolKey;
}

function sumDollars(left: string, right: string): string {
  const atoms = (value: string) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole + fraction.padEnd(18, "0"));
  };
  const sum = (atoms(left) + atoms(right)).toString().padStart(19, "0");
  const fraction = sum.slice(-18).replace(/0+$/, "");
  return sum.slice(0, -18) + (fraction ? `.${fraction}` : "");
}

type Paid = Pick<Candle, "volumeUsd" | "volumeQuote">;

/** The dollars of a candle or a trade. Money that moved for no dollars at all had no rate when it was recorded. */
const knownUsd = ({ volumeUsd, volumeQuote }: Paid) => volumeUsd !== null && volumeQuote > 0n && !/[1-9]/.test(volumeUsd) ? null : volumeUsd;

/** The dollars of two together: only when both have them, as a part of the sum would draw the price too low. One that took no money needs none. */
export function sumUsd(left: Paid, right: Paid): string | null {
  const [earlier, later] = [knownUsd(left), knownUsd(right)];
  if (earlier === null && left.volumeQuote === 0n) return later;
  if (later === null && right.volumeQuote === 0n) return earlier;
  return earlier === null || later === null ? null : sumDollars(earlier, later);
}

function closeCandle(candles: Candle[], candle: Candle, request: ChartRequest): void {
  const at = candles.findIndex((item) => item.bucketStart === candle.bucketStart);
  if (at >= 0) candles[at] = candle;
  else if (!candles.length || candle.bucketStart > candles.at(-1)!.bucketStart) candles.push(candle);
  else if (request.from === undefined || candle.bucketStart >= request.from) throw new ChartBackfillRequired("closed candle is missing from the loaded history");
}

/** A shorter candle the server closed, inside one joined from several: the joined one reaches as far, and ends where its last part does. */
function closePart(candles: ChartCandle[], part: Candle, interval: NativeCandleInterval, page: StreamChartPage): void {
  const bucketStart = candleBucketStart(page.interval, part.bucketStart);
  const at = candles.findIndex((item) => item.bucketStart === bucketStart);
  const joined = candles[at];
  if (!joined) {
    if (part.trades > 0 && candles.length && bucketStart > candles.at(-1)!.bucketStart) throw new ChartBackfillRequired("closed candle is missing from the loaded history");
    return;
  }
  const high = higher(joined.high, part.high), low = lower(joined.low, part.low);
  const last = part.bucketStart + candleIntervalMs(interval) === bucketStart + candleIntervalMs(page.interval);
  const close = last ? part.close : joined.close;
  if (high === joined.high && low === joined.low && close === joined.close) return;
  candles[at] = { ...joined, high, low, close, ...(joined.traded && { traded: { high: higher(joined.traded.high, part.high), low: lower(joined.traded.low, part.low) } }) };
}

const higher = (a: string, b: string) => comparePrices(a, b) > 0 ? a : b;
const lower = (a: string, b: string) => comparePrices(a, b) < 0 ? a : b;

/** What a candle's trades reached, as far as it says: apart from the open it took from the one before, when it knows that. */
export const tradedRange = ({ traded, trades, close, high, low }: ChartCandle): Readonly<{ high: string; low: string }> =>
  traded ?? (trades === 1 ? { high: close, low: close } : { high, low });

/** Whether a candle must say what its trades reached: less than it is drawn over, or as far as its open, when one is known to have paid that price. */
const tellsMore = (traded: Readonly<{ high: string; low: string }>, { open, high, low }: Pick<Candle, "open" | "high" | "low">, paidOpen: boolean) =>
  traded.high !== high || traded.low !== low || (paidOpen && high !== low && (open === high || open === low));

/** What a candle's trades are known to have reached. An end at an open nobody is known to have paid says no more than the close. */
function knownRange(candle: ChartCandle & Candle): Readonly<{ high: string; low: string }> {
  const { high, low } = tradedRange(candle);
  const paid = (price: string) => price !== candle.open || tradedAtPrice(candle, price) ? price : candle.close;
  return { high: paid(high), low: paid(low) };
}

function tradedCandle(previous: ChartCandle & Candle | undefined, trade: PoolTrade & { price: string }, bucketStart: number): Candle & Pick<ChartCandle, "lastTrade" | "traded"> {
  const active = previous?.bucketStart === bucketStart ? previous : null;
  const open = active?.open ?? (previous?.breaks ? undefined : previous?.close) ?? trade.price;
  const base: ChartCandle & Candle = active ?? { bucketStart, open, high: open, low: open, close: open, volumeQuote: 0n, volumeMeme: 0n, volumeUsd: null, buys: 0, sells: 0, trades: 0 };
  // What its trades reached, apart from the open it took from before.
  const known = active && knownRange(active);
  const traded = known ? { high: higher(known.high, trade.price), low: lower(known.low, trade.price) } : { high: trade.price, low: trade.price };
  const high = higher(base.high, trade.price), low = lower(base.low, trade.price);
  return {
    ...base, close: trade.price, high, low,
    traded: tellsMore(traded, { open, high, low }, trade.price === open || (active !== null && tradedAtPrice(active, open))) ? traded : undefined,
    volumeQuote: base.volumeQuote + trade.quoteAmount,
    volumeMeme: base.volumeMeme + trade.memeAmount,
    volumeUsd: active ? sumUsd(active, { volumeUsd: trade.volumeUsd, volumeQuote: trade.quoteAmount }) : trade.volumeUsd,
    buys: base.buys + (trade.side === "buy" ? 1 : 0),
    sells: base.sells + (trade.side === "sell" ? 1 : 0),
    trades: base.trades + 1,
    lastTrade: { volumeUsd: trade.volumeUsd, quoteAmount: trade.quoteAmount },
  };
}

/** An opening round's fill hands out what the round bought: the round itself is the trade, so a fill is counted nowhere. */
export const isExecution = ({ kind }: Pick<PoolTrade, "kind">) => kind !== "opening_round_fill";

/** Last price movement within one pool's contiguous tape. A trade's side does not predict its price. */
export function livePriceMove(tape: readonly Pick<PoolTrade, "kind" | "price">[] | undefined): "up" | "down" | "flat" | null {
  if (!tape) return null;
  let latest: string | undefined;
  for (let i = tape.length - 1; i >= 0; i--) {
    const trade = tape[i]!;
    if (!isExecution(trade)) continue;
    if (trade.price === null) return null;
    if (latest !== undefined) {
      const change = comparePrices(latest, trade.price);
      return change > 0 ? "up" : change < 0 ? "down" : "flat";
    }
    latest = trade.price;
  }
  return null;
}

/** A second with trades nobody here has seen: its price is known, and its open, high, low and volume are not. */
const priceOnly = (candle: Candle, price: string): ChartCandle & Candle =>
  ({ ...candle, open: price, high: price, low: price, close: price, volumeQuote: 0n, volumeMeme: 0n, volumeUsd: null, buys: 0, sells: 0, trades: 0, unseen: true });

/** Live is built from its trades alone: what one without a price did to it is not known, so the next candle starts anew. */
function breakAfter(candles: ChartCandle[], bucketStart: number): void {
  const last = candles.at(-1);
  if (last && bucketStart >= last.bucketStart) candles[candles.length - 1] = { ...last, breaks: true };
}

function addTrade(candles: Candle[], trade: PoolTrade, interval: CandleInterval, request: ChartRequest): void {
  if (!isExecution(trade)) return;
  const bucketStart = candleBucketStart(interval, trade.timestampMs);
  if (request.from !== undefined && bucketStart < request.from) return;
  const previous: ChartCandle & Candle | undefined = candles.at(-1);
  if (trade.price === null) {
    if (interval === "1s") breakAfter(candles, bucketStart);
    return;
  }
  if (previous && bucketStart < previous.bucketStart) throw new ChartBackfillRequired("trade precedes the loaded head");
  if (!previous && request.from !== undefined) throw new ChartBackfillRequired("bounded empty history has no previous-close anchor");
  const candle = previous?.bucketStart === bucketStart && previous.unseen
    ? { ...priceOnly(previous, trade.price), lastTrade: { volumeUsd: trade.volumeUsd, quoteAmount: trade.quoteAmount } }
    : tradedCandle(previous, { ...trade, price: trade.price }, bucketStart);
  if (previous?.bucketStart === bucketStart) candles[candles.length - 1] = candle;
  else candles.push(candle);
}

export function candlesFromTrades(trades: readonly PoolTrade[]): Candle[] {
  const candles: Candle[] = [];
  for (const trade of trades) addTrade(candles, trade, "1s", { interval: "1s", capped: false });
  return candles;
}

/**
 * Live's candles from its list of trades. One cut to its most (`truncated`) can begin inside a second, whose earlier
 * trades may be its high: that second is left out. When it is the only one, its last price is all that is known of it.
 */
export function wholeSeconds(trades: readonly PoolTrade[], truncated: boolean): Candle[] {
  const candles = candlesFromTrades(trades);
  const [first, second] = candles;
  if (!truncated || !first) return candles;
  if (second) return candles.slice(1);
  return [priceOnly(first, first.close)];
}

/** Whether two reads tell of one trade alike, in all that its candle counts. */
const sameExecution = (a: PoolTrade, b: PoolTrade) => a.cursor === b.cursor && a.timestampMs === b.timestampMs && a.kind === b.kind && a.price === b.price && a.side === b.side
  && a.quoteAmount === b.quoteAmount && a.memeAmount === b.memeAmount && a.volumeUsd === b.volumeUsd;

/**
 * A new read of Live's tape after the page it follows. Where the read reaches back to trades the page has, without a
 * difference, the page's candles stand and only what is newer is added: a read of a busy pool holds a few seconds.
 */
export function continueLive(held: StreamChartPage | null, read: StreamChartPage): StreamChartPage {
  const known = held?.liveTrades;
  // A read of every trade there is stands by itself, also where it corrects what was held.
  if (!held || !known?.length || !read.liveTrades || read.truncated === false || held.poolKey !== read.poolKey) return read;
  const last = known.at(-1)!.cursor;
  const at = read.liveTrades.findIndex(({ cursor }) => cursor === last);
  const met = Math.min(at + 1, known.length);
  const differs = (trade: PoolTrade, index: number) => !sameExecution(trade, read.liveTrades![at + 1 - met + index]!);
  if (at < 0 || known.slice(-met).some(differs)) return read;
  const candles = [...held.candles];
  try {
    for (const trade of read.liveTrades.slice(at + 1)) addTrade(candles, trade, "1s", { interval: "1s", capped: false });
  } catch {
    return read;
  }
  return { ...read, truncated: held.truncated || read.truncated, candles: candles.slice(-LIVE_CANDLES) };
}

/** A Live trace point. A null price ends the trace until the next priced execution. */
export type LivePricePoint = Readonly<{ timestampMs: number; price: string | null }>;

/**
 * Live's price over `[from, through]`, drawn as steps: the last execution
 * before `from` opens the window, each later execution changes the price, and
 * the last price holds to `through`, the end of confirmed coverage. An
 * execution without a price breaks the trace. `executions` is the newest
 * contiguous tape, oldest first, without opening-round fills.
 */
export function liveTrace(executions: readonly PoolTrade[], from: number, through: number): LivePricePoint[] {
  if (through < from) return [];
  const before = executions.findLast(({ timestampMs }) => timestampMs < from);
  const points: LivePricePoint[] = before && before.price !== null ? [{ timestampMs: from, price: before.price }] : [];
  for (const { timestampMs, price } of executions) {
    if (timestampMs >= from && timestampMs <= through) points.push(...traceStep(points.at(-1), timestampMs, price));
  }
  const last = points.at(-1);
  return last?.price != null && last.timestampMs < through ? [...points, { timestampMs: through, price: last.price }] : points;
}

/** A priced execution moves the trace; an unpriced one holds the price up to it, then breaks. */
function traceStep(held: LivePricePoint | undefined, timestampMs: number, price: string | null): LivePricePoint[] {
  if (price !== null) return [{ timestampMs, price }];
  if (held?.price == null) return [];
  const hold = held.timestampMs < timestampMs - 0.5 ? [{ timestampMs: timestampMs - 0.5, price: held.price }] : [];
  return [...hold, { timestampMs, price: null }];
}

/** The most seconds Live keeps: half an hour of a coin that trades every second. */
const LIVE_CANDLES = 1_800;

function applyLiveTrade(page: StreamChartPage, tape: readonly PoolTrade[], trade: PoolTrade, request: ChartRequest): StreamChartPage {
  const last = tape.at(-1);
  if (last && compareEventCursors(trade.cursor, last.cursor) <= 0) {
    if (tape.some(({ cursor }) => cursor === trade.cursor)) return page;
    throw new ChartBackfillRequired("trade precedes the loaded tape");
  }
  const liveTrades = [...tape, trade].slice(-TRADE_PAGE.max);
  // The candles outlive the tape: a second with more trades than it holds keeps its open, its high and all its volume.
  // Whole seconds leave at the start, so a candle never changes for being old.
  const candles = page.candles.slice(1 - LIVE_CANDLES);
  addTrade(candles, trade, page.interval, request);
  return { ...page, liveTrades, candles, truncated: page.truncated || liveTrades.length === TRADE_PAGE.max };
}

/** Writes a trade or a closed candle into `candles`. False for a candle size this chart is not made of. */
function addFrame(candles: Candle[], frame: Extract<ChartFrame, { type: "trade" | "candle_closed" }>, page: StreamChartPage, request: ChartRequest): boolean {
  if (frame.type === "trade") addTrade(candles, frame.trade, page.interval, request);
  else if (frame.interval === page.interval) closeCandle(candles, frame.candle, request);
  else if (frame.interval === sourceCandleInterval(page.interval)) closePart(candles, frame.candle, frame.interval, page);
  else return false;
  return true;
}

/** Apply ordered, previously unseen frames after the HTTP checkpoint fence. No gap filling. */
export function applyChartFrame(page: StreamChartPage, frame: ChartFrame, request: ChartRequest): StreamChartPage {
  if (frame.poolKey !== page.poolKey || page.interval !== request.interval) throw new ChartBackfillRequired("route changed");
  if (frame.type === "lifecycle") throw new ChartBackfillRequired("lifecycle changed");
  // A round's state is not a candle; the stream hands it to the coin page instead.
  if (frame.type === "opening_round") return page;
  const migration = page.migration;
  if (frame.type === "trade" && migration && (page.source === "curve" ? compareEventCursors(frame.trade.cursor, migration.cursor) >= 0 : compareEventCursors(frame.trade.cursor, migration.cursor) <= 0)) {
    throw new ChartBackfillRequired("trade crosses the committed migration");
  }
  if (page.liveTrades && frame.type === "trade") return applyLiveTrade(page, page.liveTrades, frame.trade, request);
  const candles = [...page.candles];
  if (!addFrame(candles, frame, page, request)) return page;
  for (let index = 1; index < candles.length; index++) {
    if (candles[index].open !== candles[index - 1].close) throw new ChartBackfillRequired("authoritative close changed the next open");
  }
  return trimChartPage(page, candles, request);
}

function trimChartPage(page: StreamChartPage, candles: readonly Candle[], request: ChartRequest): StreamChartPage {
  const kept = candles.filter((candle) => request.from === undefined || candle.bucketStart >= request.from).slice(-(request.limit ?? 2000));
  return { ...page, candles: kept, ...(request.capped && kept.length < candles.length && { truncated: true }) };
}
