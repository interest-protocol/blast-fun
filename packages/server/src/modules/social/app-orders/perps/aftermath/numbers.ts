import { WAD, type MarketOnChain, type PositionOnChain } from "./chain.ts";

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

/** A position with its funding settled. `margin` is in USDC, `quote` in dollars and below zero for a short. */
export type Holding = Readonly<{ margin: bigint; base: bigint; quote: bigint; /** Of its leverage, or the market's when that asks for more. */ ratio: bigint }>;

/** The rates as they are when the contract settles them at `atMs`: an hour that ended is counted by the next trade. */
function rates({ funding }: MarketOnChain, atMs: number) {
  const hours = Math.min(3, Math.floor(atMs / funding.everyMs) - Math.floor(funding.updatedAtMs / funding.everyMs));
  const due = hours > 0 ? times(funding.premium, over(BigInt(hours * funding.everyMs), BigInt(funding.periodMs))) : 0n;
  return { long: funding.long + due, short: funding.short + due };
}

/** Funding in dollars that isn't settled yet, below zero when the person pays. */
export function openFunding(market: MarketOnChain, position: PositionOnChain, atMs: number): bigint {
  const now = rates(market, atMs);
  return times(position.base < 0n ? now.short - position.fundingShort : now.long - position.fundingLong, -position.base);
}

export function holdingOf(market: MarketOnChain, position: PositionOnChain, atMs: number): Holding {
  return {
    margin: position.margin + over(openFunding(market, position, atMs), market.money.price),
    base: position.base, quote: position.quote, ratio: larger(position.initialRatio, market.initialRatio),
  };
}

/** A trade of `base` (below zero sells) for `quote` dollars. One that makes the position smaller settles its share of the profit. */
export function traded(holding: Holding, trade: Readonly<{ base: bigint; quote: bigint; fee: bigint }>, money: bigint): Holding & Readonly<{ profit: bigint }> {
  const grows = holding.base === 0n || holding.base > 0n === trade.base > 0n;
  if (!grows && abs(trade.base) > abs(holding.base)) throw new RangeError("A close can't pass zero.");
  const part = grows ? 0n : (holding.quote * abs(trade.base)) / abs(holding.base);
  const profit = grows ? 0n : -trade.quote - part;
  return {
    ...holding, base: holding.base + trade.base, quote: grows ? holding.quote + trade.quote : holding.quote - part,
    margin: holding.margin + over(profit - trade.fee, money), profit,
  };
}

/** Profit or loss in dollars at a price, without funding and fees. */
export const profitAt = ({ base, quote }: Holding, price: bigint): bigint => times(base, price) - quote;
/** What the holding's leverage asks for, in dollars. */
export const needAt = ({ base, ratio }: Holding, price: bigint): bigint => times(times(abs(base), price), ratio);
/** Margin in USDC that can leave. A profit doesn't count: the contract hands out only money that is there. */
export function freeMargin(holding: Holding, price: bigint, money: bigint): bigint {
  if (holding.base === 0n) return larger(holding.margin, 0n);
  return larger(0n, over(times(holding.margin, money) + smaller(profitAt(holding, price), 0n) - needAt(holding, price), money));
}

/**
 * The mark price at which a liquidation starts, or null when none can. Waiting orders count as if they had filled: the
 * contract asks margin for the larger of all buys or all sells.
 */
export function liquidationPrice({ margin, base, quote }: Holding, market: MarketOnChain, waiting: Readonly<{ bids: bigint; asks: bigint }> = { bids: 0n, asks: 0n }): bigint | null {
  if (base === 0n) return null;
  const counted = larger(abs(base + waiting.bids), abs(base - waiting.asks));
  const slope = base - times(counted, market.maintenanceRatio);
  const start = quote - times(margin, market.money.price);
  // A long falls into it, a short rises into it.
  const price = base > 0n ? (slope > 0n ? over(start, slope) : null) : over(start, slope);
  return price !== null && price > 0n ? price : null;
}

/** Best price first, in billionths. */
export type Level = Readonly<{ price: bigint; size: bigint }>;
/** What `size` billionths cost against these offers, in dollars, or null when they are too few. */
export function costOf(levels: readonly Level[], size: bigint, worst: bigint, buys: boolean): bigint | null {
  let left = size;
  let quote = 0n;
  for (const level of levels) {
    if (left === 0n || (buys ? level.price > worst : level.price < worst)) break;
    const taken = smaller(left, level.size);
    quote += taken * level.price;
    left -= taken;
  }
  return left === 0n ? quote : null;
}
