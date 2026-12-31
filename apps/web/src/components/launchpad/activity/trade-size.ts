import { compareExact, exactDecimal, type Exact } from "@blast/core/web/exact-amount.ts";

/** The smallest trade a list shows, in dollars. `0` still leaves out the tiny trades no list shows. */
export const TRADE_SIZES = [0, 1, 100, 1_000, 10_000] as const;
export type TradeSize = (typeof TRADE_SIZES)[number];
export const DEFAULT_TRADE_SIZE: TradeSize = 1;

/** `≥ $1K`; every size is "Any size". */
export function tradeSizeLabel(size: TradeSize): string {
  if (size === 0) return "Any size";
  return "≥ $" + (size >= 1_000 ? size / 1_000 + "K" : size);
}

/** How many of the coin's latest trades say what is big for it. */
const BIG_SAMPLE = 200;
/** One trade in twenty. */
const BIG_SHARE = 20;
const BIG_MIN: Exact = { n: 50n, scale: 0 };

/** The dollars from which a trade is a big one: the largest 5% of the latest 200, and never under $50. */
export function bigTradeFloor(usd: readonly (string | null)[]): Exact {
  const sample = usd.slice(0, BIG_SAMPLE);
  const values = sample.map(value => exactDecimal(value))
    .filter((value): value is Exact => value !== null && compareExact(value, BIG_MIN) >= 0)
    .sort((a, b) => compareExact(b, a));
  const places = Math.ceil(sample.length / BIG_SHARE);
  return values.length > places ? values[places - 1]! : BIG_MIN;
}

export function isBigTrade(usd: string | null, floor: Exact): boolean {
  const value = exactDecimal(usd);
  return value !== null && compareExact(value, floor) >= 0;
}
