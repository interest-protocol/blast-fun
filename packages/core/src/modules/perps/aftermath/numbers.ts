import { WAD, type MarketOnChain } from "./chain.ts";

/** Aftermath's own sums, in 10^18ths as its contract does them. Nothing here reads the chain or a clock. */

export const times = (a: bigint, b: bigint) => (a * b) / WAD;
export const over = (a: bigint, b: bigint) => (a * WAD) / b;
export const abs = (value: bigint) => (value < 0n ? -value : value);
export const larger = (a: bigint, b: bigint) => (a > b ? a : b);
export const smaller = (a: bigint, b: bigint) => (a < b ? a : b);
export const floorTo = (value: bigint, step: bigint) => value - (value % step);
export const ceilTo = (value: bigint, step: bigint) => ((value + step - 1n) / step) * step;
/** Prices and sizes in the bytes count billionths, money counts millionths. */
export const BILLIONTH = 10n ** 9n;
export const MILLIONTH = 10n ** 12n;

/** The middle one of three: the index with the funding that is due, the index with the order book's average distance, and the book now. */
export function markPrice({ funding, index, spread, bestBid, bestAsk }: MarketOnChain, nowMs: number): bigint {
  const next = funding.updatedAtMs - (funding.updatedAtMs % funding.everyMs) + funding.everyMs;
  const left = over(BigInt(Math.max(nowMs, next) - nowMs), BigInt(funding.periodMs));
  const byFunding = index.average + times(funding.premium, left);
  const bySpread = index.average + spread;
  const book = bestBid === null || bestAsk === null ? index.price : ((bestAsk + bestBid) / 2n) * BILLIONTH;
  return larger(smaller(bySpread, byFunding), smaller(larger(bySpread, byFunding), book));
}

/** The highest whole leverage that a margin ratio allows. The ratio of 15x is rounded up on chain, so plain division gives 14. */
export const leverageOf = (ratio: bigint): number => Number(ceilTo(WAD, ratio - 1n) / (ratio - 1n)) - 1;

/** What someone pays an hour for each dollar of a long. Below zero, the shorts pay. */
export const hourlyFunding = ({ funding, index }: MarketOnChain): bigint => over((funding.premium * 3_600_000n) / BigInt(funding.periodMs), index.price);

/** Whether the market still takes one holding that grows from `before` to `after`. */
export function roomInMarket({ openInterest, mostOpenInterest, openInterestThreshold, mostShareOfOpenInterest }: MarketOnChain, before: bigint, after: bigint): boolean {
  const total = openInterest + larger(0n, abs(after) - abs(before));
  return total <= mostOpenInterest && (total <= openInterestThreshold || abs(after) <= times(total, mostShareOfOpenInterest));
}

/** The largest size, in billionths, that a holding of `held` can still grow by. What the leverage or the order book allows is another matter. */
export function largestNew(market: MarketOnChain, held: bigint): bigint {
  const { openInterest, mostOpenInterest, openInterestThreshold, mostShareOfOpenInterest: share, lot } = market;
  const total = mostOpenInterest - openInterest;
  // Above the threshold one holding may only be a part of everything, which its own growth makes larger.
  const shared = share >= WAD ? total : over(times(openInterest, share) - abs(held) - 1n, WAD - share) - 1n;
  const size = floorTo(larger(0n, smaller(total, larger(openInterestThreshold - openInterest, shared))) / BILLIONTH, lot);
  // Rounding above can take one lot that still fits.
  return roomInMarket(market, held, abs(held) + (size + lot) * BILLIONTH) ? size + lot : size;
}
