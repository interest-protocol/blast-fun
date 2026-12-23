import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { normalizeStructTag } from "@mysten/sui/utils";
import { createQuoteOf, PRESALE_PAR_QUOTE_TYPES } from "@blast/core/web/contracts/create.ts";
import { PRICE_TIER_SPAN_MS, type SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { sameCoin, type DcaOrder, type LimitOrder } from "./aftermath-orders.ts";

export type Fill = Readonly<{ at: number; digest: string; paid: bigint; received: bigint }>;
export type Order = ReturnType<typeof describeOrder>;

function quotePriority(type: string) {
  if (PRESALE_PAR_QUOTE_TYPES.includes(type) || coreCoin(type)?.category === "Stablecoin") return 3;
  if (type === normalizeStructTag("0x2::sui::SUI")) return 2;
  return createQuoteOf(type) ? 1 : 0;
}

function executions(order: DcaOrder): Fill[] {
  return order.trades.flatMap(trade => {
    if (!sameCoin(trade.allocatedCoin.coin, order.overview.allocatedCoin.coin) ||
        !sameCoin(trade.buyCoin.coin, order.overview.buyCoin.coin)) return [];
    const paid = BigInt(trade.allocatedCoin.amount);
    const received = BigInt(trade.buyCoin.amount);
    return paid > 0n && received > 0n && trade.txnTimestamp > 0
      ? [{ paid, received, at: trade.txnTimestamp, digest: trade.txnDigest }] : [];
  }).sort((a, b) => a.at - b.at);
}

function isBuy(input: string, output: string, coin?: string) {
  const difference = quotePriority(input) - quotePriority(output);
  return difference === 0 && coin ? sameCoin(output, coin) : difference >= 0;
}

function orderStatus(limit: LimitOrder | null, dca: DcaOrder | null, paid: bigint, active: boolean) {
  if (!limit) return active ? "Active" : dca?.overview.tradesRemaining === 0 ? "Completed" : "Ended";
  if (limit.status === "Active") return paid ? "Partly filled" : "Waiting";
  if (limit.status === "Canceled") return "Cancelled";
  return limit.status === "StopLossTriggered" ? "Stopped out" : limit.status;
}

export function limitDistance(buy: boolean, target: number, price: number) {
  const gap = (target / price - 1) * 100;
  if (buy ? gap >= 0 : gap <= 0) return "At limit or better";
  return (Math.abs(gap) < .1 ? "<0.1" : Math.abs(gap).toFixed(1)) + (buy ? "% drop needed" : "% rise needed");
}

export function describeOrder(raw: DcaOrder | LimitOrder, active: boolean, coin?: string) {
  const dca = "overview" in raw ? raw : null;
  const limit = "overview" in raw ? null : raw;
  const info = "overview" in raw ? raw.overview : raw;
  const input = normalizeStructTag(info.allocatedCoin.coin);
  const output = normalizeStructTag(info.buyCoin.coin);
  const buy = isBuy(input, output, coin);
  const fills = dca ? executions(dca) : [];
  const paid = "overview" in raw ? raw.overview.totalSpent : raw.currentAmountSold;
  const received = limit ? limit.currentAmountBought : info.buyCoin.amount;
  const status = orderStatus(limit, dca, paid, active);
  return {
    id: raw.objectId, kind: dca ? "DCA" as const : "Limit" as const, buy, status, active,
    asset: buy ? output : input, quote: buy ? input : output, created: info.created,
    recipient: info.recipient, remaining: info.allocatedCoin.amount > paid ? info.allocatedCoin.amount - paid : 0n,
    allocation: info.allocatedCoin.amount, paid, received, fills, dca, limit,
  };
}

export function orderList(dca: readonly DcaOrder[], limits: readonly LimitOrder[], active: boolean, coin?: string) {
  return [...dca, ...limits].filter(raw => {
    const info = "overview" in raw ? raw.overview : raw;
    return !coin || sameCoin(info.allocatedCoin.coin, coin) || sameCoin(info.buyCoin.coin, coin);
  }).map(raw => describeOrder(raw, active, coin)).sort((a, b) => b.created.timestamp - a.created.timestamp);
}

/** Ratios for display only. Divide the summed base units once, including unequal fills. */
export function orderPrices(order: Order, assetDecimals: number, quoteDecimals: number) {
  const price = (paid: bigint, received: bigint) => {
    if (paid <= 0n || received <= 0n) return null;
    return Number(order.buy ? paid : received) / Number(order.buy ? received : paid) * 10 ** (assetDecimals - quoteDecimals);
  };
  const average = price(order.paid, order.received);
  const target = order.limit ? price(order.allocation, order.limit.buyCoin.amount) : null;
  const fills = order.fills.map(fill => ({ ...fill, value: price(fill.paid, fill.received)! }));
  return { average, target, fills };
}

export type OrderPrices = ReturnType<typeof orderPrices>;
export type Point = Readonly<{ at: number; value: number }>;
/** A price in the quote coin; `rate` is the dollar rate it was worked out with, when it came from two dollar prices. */
type PricePoint = Point & Readonly<{ rate?: number }>;
/** A price in the quote coin at a moment (null: now), as the market cap it stands for; null when that moment's dollar rate is not known. */
export type CapScale = (price: number, at: number | null, rate?: number) => number | null;
/** The quote coin's dollar prices, and how long each stands for: kept by five minutes, by the hour or by the day. */
export type Rates = Readonly<{ points: readonly Point[]; span: number }>;

/** Kept by the day, a price still stands for half a day at most. */
const LONGEST_REACH_MS = 12 * 3_600_000;

/** The rate nearest a moment, unless the prices have a gap there. */
function rateNear({ points, span }: Rates, at: number): number | null {
  const nearest = points.reduce<Point | null>((best, rate) => (best && Math.abs(best.at - at) <= Math.abs(rate.at - at) ? best : rate), null);
  return nearest && Math.abs(nearest.at - at) <= Math.min(span, LONGEST_REACH_MS) ? nearest.value : null;
}

/**
 * Prices as market caps, the ticket's own measure, each at its own moment's dollar rate, as the coin's chart drew it then.
 * A stablecoin whose rate is not known counts as $1, as everywhere on the site (Jose, 2026-12-19), never as it is today.
 */
export function capScale(order: Order, rates: Rates, { cap, quotePerToken, quoteUsd }: Readonly<{ cap: number; quotePerToken: number; quoteUsd: number | null }>): CapScale {
  const today = cap / quotePerToken;
  const unknown = coreCoin(order.quote)?.category === "Stablecoin" ? 1 : null;
  const now = quoteUsd || unknown;
  return (price, at, rate) => {
    if (at === null) return price * today;
    const then = rate ?? rateNear(rates, at) ?? unknown;
    return now && then ? price * today * then / now : null;
  };
}

/** When a limit traded: a filled one as it finished. Aftermath gives no time for a part that filled on the way. */
export function tradedAt({ limit }: Order): number | null {
  return limit && ["Filled", "StopLossTriggered"].includes(limit.status) ? limit.finished?.timestamp ?? null : null;
}

/** The order's prices as market caps; null when any of them cannot be read as one, so the order never mixes the two. */
export function pricesAsCaps(order: Order, { average, target, fills }: OrderPrices, scale: CapScale): OrderPrices | null {
  const caps: OrderPrices["fills"] = fills.flatMap((fill) => {
    const value = scale(fill.value, fill.at);
    return value === null ? [] : [{ ...fill, value }];
  });
  const at = tradedAt(order);
  // An open limit waits for a price in the quote coin, so its cap is today's.
  const goal = target === null ? null : scale(target, order.active ? null : at ?? order.created.timestamp);
  const mean = averageCap(order, caps) ?? (average === null || at === null ? null : scale(average, at));
  // An open limit shows its target; what filled on the way has no time, so no cap either.
  const unread = caps.length < fills.length || (target !== null && goal === null) || (average !== null && mean === null && !(order.limit && order.active));
  return unread ? null : { average: mean, target: goal, fills: caps };
}

/** The trades' caps weighed by the coins each moved; null with no trades listed. */
function averageCap(order: Order, caps: OrderPrices["fills"]): number | null {
  const coins = (fill: Fill) => Number(order.buy ? fill.received : fill.paid);
  const total = caps.reduce((sum, fill) => sum + coins(fill), 0);
  return total > 0 ? caps.reduce((sum, fill) => sum + fill.value * coins(fill), 0) / total : null;
}

const HOUR_MS = 3_600_000;
const LEAST_CONTEXT_MS = 6 * HOUR_MS;

/**
 * The stretch an order's chart shows: the order itself with as much market on either side as it ran
 * for, six hours at least, so the trader sees where on the chart they bought (Jose, 2026-12-23).
 * Trades minutes apart get less around them, half an hour at least, or their marks would be one dot.
 */
export function chartSpan(from: number, to: number, now: number, trades: readonly Pick<Point, "at">[] = []): Readonly<{ from: number; to: number }> {
  const gap = trades.slice(1).reduce((least, trade, i) => Math.min(least, trade.at - trades[i]!.at), Infinity);
  const context = Math.min(LEAST_CONTEXT_MS, Math.max(HOUR_MS / 2, 16 * gap));
  const around = Math.max(to - from, context);
  return { from: from - around, to: Math.min(to + around, Math.max(now, to)) };
}

/** Where on the chart, in percent of it. */
type Place = Readonly<{ x: number; y: number }>;

/** Trades from `first` to `last` (as listed) drawn as one mark, where the first of them was. */
export type TradeMark = Place & Readonly<{ first: number; last: number }>;

/** A mark's width with the ring around it, in pixels: any nearer and one hides the other. */
const MARK_PX = 14;

/** Trades a minute apart at about one price land on one spot of a chart of hours: they are one mark there. `size`: the chart's, in pixels. */
export function tradeMarks(places: readonly Place[], size: Readonly<{ width: number; height: number }>): TradeMark[] {
  const marks: (Place & { first: number; last: number })[] = [];
  places.forEach(({ x, y }, i) => {
    const mark = marks.at(-1);
    const apart = mark ? Math.hypot((x - mark.x) * size.width, (y - mark.y) * size.height) / 100 : Infinity;
    if (mark && apart < MARK_PX) mark.last = i;
    else marks.push({ first: i, last: i, x, y });
  });
  return marks;
}

/** Fewer points than this do not draw a price's move. */
const LEAST_POINTS = 12;

/**
 * The market points inside a span. Old prices are kept by the day, too far apart for a short order, so
 * then the nearest days around it are drawn instead; never when the prices only begin after the order.
 */
export function pointsAround(market: readonly Point[], span: Readonly<{ from: number; to: number }>): Point[] {
  const inside = market.filter((point) => point.at >= span.from && point.at <= span.to);
  const first = market[0];
  if (inside.length >= LEAST_POINTS || !first || first.at > span.to) return inside;
  const middle = (span.from + span.to) / 2;
  const nearest = [...market].sort((a, b) => Math.abs(a.at - middle) - Math.abs(b.at - middle)).slice(0, LEAST_POINTS);
  return nearest.sort((a, b) => a.at - b.at);
}

/** The quote coin's dollar prices, its latest one included: the history ends with the last whole bucket, and a trade a minute ago is after it. */
export function quoteRates(quote: SocialPriceHistory | undefined): Rates {
  if (!quote) return { points: [], span: 0 };
  const points = quote.points.map(([at, value]) => ({ at, value: Number(value) }));
  const { price_usd: latest, price_as_of_ms: at } = quote;
  return { points: latest && at ? [...points, { at, value: Number(latest) }] : points, span: PRICE_TIER_SPAN_MS[quote.tier] };
}

/** Compare like units only. Never convert historical prices with today's quote. */
export function marketPoints(asset: SocialPriceHistory | undefined, quote: SocialPriceHistory | undefined, quoteType: string): PricePoint[] {
  if (!asset) return [];
  if (asset.quote && sameCoin(asset.quote.coin_type, quoteType)) {
    return asset.quote.points.map(([at, value]) => ({ at, value: Number(value) }));
  }
  if (!quote) return [];
  const span = Math.max(PRICE_TIER_SPAN_MS[asset.tier], PRICE_TIER_SPAN_MS[quote.tier]);
  const bucket = (at: number) => Math.floor(at / span);
  const rates = new Map(quote.points.map(([at, value]) => [bucket(at), Number(value)]));
  return asset.points.flatMap(([at, price]) => {
    const rate = rates.get(bucket(at));
    return rate && rate > 0 && Number(price) > 0 ? [{ at, value: Number(price) / rate, rate }] : [];
  });
}

export function orderTitle(order: Order, asset: string, quote: string) {
  if (order.active) return order.buy ? "Buying " + asset : "Sell " + asset + " for " + quote;
  if (!order.paid) return (order.buy ? "Buy " : "Sell ") + asset;
  return (order.buy ? "Bought " : "Sold ") + asset;
}

/** An order's newest moment and the transaction that proves it: its last trade, how a limit ended, else when it was placed. */
export function lastTrade({ fills, limit, created }: Order): Readonly<{ at: number; digest: string }> {
  const fill = fills.at(-1);
  if (fill) return { at: fill.at, digest: fill.digest };
  const end = limit?.finished ?? created;
  return { at: end.timestamp, digest: end.txnDigest };
}

const DONE: readonly string[] = ["Completed", "Filled"];

/** What an order is doing or did, in its colour, and how it ended when that was not in full. */
export function orderOutcome({ active, buy, paid, status }: Order): Readonly<{ text: string; tone: "up" | "down" | null; note?: string }> {
  const tone = buy ? "up" : "down";
  if (active) return { text: buy ? "Buying" : "Selling", tone };
  if (!paid) return { text: status, tone: null };
  return { text: buy ? "Bought" : "Sold", tone, note: DONE.includes(status) ? undefined : status };
}
