import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";

/**
 * Home's top carousel shows these coins only (Jose, 2026-12-03: "carousel for nogas + joey only random").
 * An editorial pick, not a ranking: NOGAS by its sale, JOEY by its coin type, as Home's ids read keys them.
 */
export const HOME_FEATURED_COINS = [
  "0xeb9dce118d582bb2ed3e5cb7da316ed0afc6365a5eeb0e20184fb32d3f533944",
  "0xbcd73dc8d774982c2da4e07cd1c6803ec29e128821d1ade9e9a7ce4975b44944::joey::JOEY",
] as const;

/**
 * The tab streams at most `maxPriceCoinsPerClient` coin prices, newest subscriber first. Home's list stops short of
 * it, so a full page of graduated rows never pushes these slides, or two rows, off the live price.
 */
export const HOME_LIST_PRICE_COINS = MARKET_STREAM_BUDGET.maxPriceCoinsPerClient - HOME_FEATURED_COINS.length;

/** Coins shown side by side on a wide bar; more than this rotate a pair at a time (Jose, 2026-12-03). */
export const FEATURED_PER_VIEW = 2;

/** The wide bar's pages: the coins in order, two to a page, the last page holding what is left. */
export function featuredPages<T>(items: readonly T[]): readonly (readonly T[])[] {
  return Array.from({ length: Math.ceil(items.length / FEATURED_PER_VIEW) }, (_, index) => items.slice(index * FEATURED_PER_VIEW, (index + 1) * FEATURED_PER_VIEW));
}
