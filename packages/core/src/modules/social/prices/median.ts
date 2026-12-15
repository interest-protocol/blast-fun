import { addExact, compareExact, exactDecimal, exactText, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";

/** Each observation carries its price until the next timestamp. Trade count has no weight. */
export type MedianPoint = readonly [number, string];

/** Reject thin series. Callers with a fixed cutoff must also validate the endpoints. */
export const PRICE_MEDIAN_MIN_POINTS = 12;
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
