import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";

/** Optional third slot. A malformed setting must not break the entire batch. */
const extraCoin = process.env.NEXT_PUBLIC_BLAST_HOME_FEATURED_COIN?.trim();

/** Home uses the NOGAS presale ID and canonical coin types for standalone launches. */
export const HOME_FEATURED_COINS = [...new Set([
  "0xeb9dce118d582bb2ed3e5cb7da316ed0afc6365a5eeb0e20184fb32d3f533944",
  "0xbcd73dc8d774982c2da4e07cd1c6803ec29e128821d1ade9e9a7ce4975b44944::joey::JOEY",
  ...(extraCoin && COIN_TYPE.test(extraCoin) ? [extraCoin] : []),
])] as const;

/** Fisher–Yates on a copy keeps the shared request and cache key in their original order. */
export function shuffledFeaturedIds(): readonly string[] {
  const ids = [...HOME_FEATURED_COINS];
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  return ids;
}

/**
 * The tab streams at most `maxPriceCoinsPerClient` coin prices, newest subscriber first. Home's list stops short of
 * it, so a full page of graduated rows keeps live prices for the featured coins and the top rows.
 */
export const HOME_LIST_PRICE_COINS = MARKET_STREAM_BUDGET.maxPriceCoinsPerClient - HOME_FEATURED_COINS.length;

/** Coins shown side by side on a wide bar; more than this rotate a pair at a time (Jose, 2026-12-03). */
export const FEATURED_PER_VIEW = 2;

/** The wide bar's pages: the coins in order, two to a page, the last page holding what is left. */
export function featuredPages<T>(items: readonly T[]): readonly (readonly T[])[] {
  return Array.from({ length: Math.ceil(items.length / FEATURED_PER_VIEW) }, (_, index) => items.slice(index * FEATURED_PER_VIEW, (index + 1) * FEATURED_PER_VIEW));
}
