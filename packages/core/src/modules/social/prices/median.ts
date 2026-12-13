import { addExact, compareExact, exactDecimal, exactText, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";

/**
 * The middle of a coin's prices over a window, for the figures that are set
 * once and then live for a coin's whole life — a launch's starting liquidity
 * and raise target (`launchDefaultAmounts`), and the raise floor they are
 * checked against. A quote coin can move 40% in an hour, and the price now is
 * whatever the last trade said: setting a launch's size from it hands the
 * creator a target that was wrong the moment they typed it, and they cannot
 * tell, because the dollar figure looked right.
 *
 * **Weighted by time, not by how often a price printed.** Each price counts
 * for as long as it stood — until the next point — and the middle is the price
 * the window spent half its time at or below. Counting prices instead would
 * hand the window to whoever traded most: a coin quiet for 21 hours at $1 and
 * then pumped for 3 prints every bucket, so a count puts 36 prices at $2
 * against one at $1 and calls $2 the day's middle. By time, $1 stood for 21 of
 * 24 hours and is the answer. That is the whole point — a creator raising in a
 * quiet coin must not be able to pump it for an afternoon and have the day's
 * middle follow.
 *
 * **The middle, never the mean.** One print at ten times the price moves a
 * mean and leaves the middle where it was. Where the weight falls exactly on
 * half, the two prices either side are averaged — the standard definition —
 * and that average is exact, never a float: halving a decimal is `x5` with one
 * more place.
 *
 * The points come from `GET /api/social/prices` (`contracts/prices.ts`): a
 * bucket holding the last price in it, oldest first, and a bucket with no
 * trade has no row. The server also opens a 24 h line on the price at the
 * window's start and closes it on the price now (`prices/history.ts`), so a
 * real answer normally spans the whole window; carrying each price forward to
 * the next point is what those two end points are for.
 */

/** A price's own time in ms and its decimal price, as the prices read returns them. */
export type MedianPoint = readonly [number, string];

/**
 * The fewest prices worth a middle. Twelve is an hour of five-minute buckets:
 * a low bar, there to reject the coin that printed three times all day, whose
 * "middle price" is the middle of three arbitrary trades and describes
 * nothing. It is not tuned to live data, which sits far above it.
 */
export const PRICE_MEDIAN_MIN_POINTS = 12;

/**
 * How much of the window the prices must span. Half, so a middle is never
 * called from a corner of the window. The server's two end points normally
 * carry a 24 h answer to the full span; this bar bites when one of them is
 * missing, which is when the coin has no price at the window's start or no
 * price now.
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
 * The time-weighted middle of `points` over a window `windowMs` long, or null
 * when there are too few prices or they span too little of it
 * (`PRICE_MEDIAN_MIN_POINTS`, `PRICE_MEDIAN_MIN_COVERAGE`) — never a stand-in,
 * because a made-up middle is the spot price this replaces wearing another
 * name. A price that does not parse, or is zero, is not a price and is dropped
 * before anything is counted or weighed.
 */
export function priceMedian(points: readonly MedianPoint[], windowMs: number): PriceMedian | null {
  const timed: Readonly<{ at: number; price: Exact }>[] = [];
  for (const [at, price] of points) {
    const parsed = exactDecimal(price);
    if (!parsed || parsed.n === 0n || !Number.isFinite(at)) continue;
    timed.push({ at, price: parsed });
  }
  if (timed.length < PRICE_MEDIAN_MIN_POINTS) return null;
  // The read returns them oldest first; sorting makes the weights independent of that promise.
  timed.sort((a, b) => a.at - b.at);
  const spanMs = timed[timed.length - 1]!.at - timed[0]!.at;
  const coverage = windowMs > 0 ? spanMs / windowMs : 0;
  if (!(coverage >= PRICE_MEDIAN_MIN_COVERAGE) || spanMs <= 0) return null;

  // Each price stands until the next one. The last has stood for no time yet, so it carries no weight;
  // the price before it is the one that held until now.
  const weighed = timed.slice(0, -1).map((point, index) => ({ price: point.price, ms: timed[index + 1]!.at - point.at }));
  weighed.sort((a, b) => compareExact(a.price, b.price));
  const half = weighed.reduce((total, each) => total + each.ms, 0);

  let stood = 0;
  for (let index = 0; index < weighed.length; index += 1) {
    const here = weighed[index]!;
    stood += here.ms;
    if (stood * 2 < half) continue;
    // Exactly half below and half above: the two prices either side share the middle.
    const next = weighed[index + 1];
    return { usd: exactText(stood * 2 === half && next ? midpoint(here.price, next.price) : here.price), points: timed.length, coverage };
  }
  return null;
}
