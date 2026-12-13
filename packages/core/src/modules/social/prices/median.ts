import { addExact, compareExact, exactDecimal, exactText, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";

/**
 * The middle of a coin's prices over a window, for the figures that are set
 * once and then live for a coin's whole life — a launch's starting liquidity
 * and raise target (`launchDefaultAmounts`), and the raise floor they are
 * checked against. A quote coin can move 40% in an hour, and the price now is
 * whatever the last trade said: setting a launch's size from it hands the
 * creator a target that was wrong the moment they typed it, and they cannot
 * tell, because the dollar figure looked right. The middle price needs half
 * the window to move, so a spike has to last that long to count.
 *
 * **The middle, never the mean.** One print at ten times the price moves a
 * mean and leaves the middle where it was; that is the whole reason this
 * exists. With an even count the two middle prices are averaged — the
 * standard definition — and that average is exact, never a float: halving a
 * decimal is `x5` with one more place.
 *
 * The points come from `GET /api/social/prices` (`contracts/prices.ts`): a
 * bucket holding the last price in it, oldest first, and **a bucket with no
 * trade has no row at all**. So this is the middle of the prices the coin
 * actually printed, not a time-weighted middle: a quiet stretch contributes
 * fewer prices than a busy one. A bucket is one row however many trades it
 * holds, which keeps the lean mild, but it is a lean, and `coverage` is what
 * makes it answerable — see `priceMedian`.
 */

/** A price's own time in ms and its decimal price, as the prices read returns them. */
export type MedianPoint = readonly [number, string];

/**
 * The fewest prices worth a middle. Twelve is an hour of five-minute buckets:
 * a low bar, there to reject the coin that printed three times all day, whose
 * "middle price" is the middle of three arbitrary trades and describes
 * nothing.
 */
export const PRICE_MEDIAN_MIN_POINTS = 12;

/**
 * How much of the window the prices must span. Half of it, because that is
 * the property being bought: a spike moves the middle only by lasting half
 * the window, and prices spanning three hours of a day give a three-hour
 * spike the whole sample, so the middle protects nothing. Measured first
 * price to last, which is what the coin actually covered.
 */
export const PRICE_MEDIAN_MIN_COVERAGE = 0.5;

/** A window's middle price: the price, how many prices it came from, and the share of the window they span. */
export type PriceMedian = Readonly<{ usd: string; points: number; coverage: number }>;

/** `(a + b) / 2`, exactly: halving a decimal is five times it with one more place. */
function midpoint(a: Exact, b: Exact): Exact {
  const sum = addExact(a, b);
  return shiftExact({ ...sum, n: sum.n * 5n }, 1);
}

/**
 * The middle of `points` over a window `windowMs` long, or null when there
 * are too few prices or they cover too little of it (`PRICE_MEDIAN_MIN_POINTS`,
 * `PRICE_MEDIAN_MIN_COVERAGE`) — never a stand-in, because a made-up middle
 * is the spot price this replaces wearing another name. A price that does not
 * parse, or is zero, is not a price and is dropped before anything is counted.
 */
export function priceMedian(points: readonly MedianPoint[], windowMs: number): PriceMedian | null {
  const prices: Exact[] = [];
  let first: number | null = null;
  let last: number | null = null;
  for (const [at, price] of points) {
    const exact = exactDecimal(price);
    if (!exact || exact.n === 0n) continue;
    prices.push(exact);
    if (first === null || at < first) first = at;
    if (last === null || at > last) last = at;
  }
  if (prices.length < PRICE_MEDIAN_MIN_POINTS || first === null || last === null) return null;
  const coverage = windowMs > 0 ? (last - first) / windowMs : 0;
  if (!(coverage >= PRICE_MEDIAN_MIN_COVERAGE)) return null;
  // Sorted by price, not by time: the middle is an order statistic.
  prices.sort(compareExact);
  const half = prices.length / 2;
  const middle = prices.length % 2 === 1
    ? prices[Math.floor(half)]!
    : midpoint(prices[half - 1]!, prices[half]!);
  return { usd: exactText(middle), points: prices.length, coverage };
}

