import type { HomeCoin, HomeCoinsPage } from "@blast/core/web/contracts/home.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";

import { homeCoinKey } from "./home-model";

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

/** `coin` draws the figures; `buy` decides Buy and its route, from whichever read is newer. */
export type FeaturedSnapshot = Readonly<{ coin: HomeCoin; checkpoint: number; buy: HomeCoin }>;

/**
 * Each featured coin as the coin list below shows it: when the list's own read holds the coin, its figures and
 * checkpoint win, so the card and the row reprice the same snapshot with the same stream and say the same 24h move.
 * The list re-reads on every trade hint; the featured read only once a minute, so the two could otherwise differ.
 * Buy follows whichever read is newer, so a list waiting on its refresh never holds an outdated sale state or route.
 */
export function featuredSnapshots(coins: readonly HomeCoin[], checkpoint: number, list: HomeCoinsPage | undefined): readonly FeaturedSnapshot[] {
  const listed = new Map((list?.coins ?? []).map((coin) => [homeCoinKey(coin), coin]));
  const listCheckpoint = list?.as_of?.checkpoint ?? 0;
  return coins.map((coin) => {
    const row = listed.get(homeCoinKey(coin));
    if (!row) return { coin, checkpoint, buy: coin };
    return { coin: row, checkpoint: listCheckpoint, buy: listCheckpoint >= checkpoint ? row : coin };
  });
}


/** Coins shown side by side on a wide bar; more than this rotate a pair at a time (Jose, 2026-12-03). */
export const FEATURED_PER_VIEW = 2;

/** The wide bar's pages: the coins in order, two to a page, the last page holding what is left. */
export function featuredPages<T>(items: readonly T[]): readonly (readonly T[])[] {
  return Array.from({ length: Math.ceil(items.length / FEATURED_PER_VIEW) }, (_, index) => items.slice(index * FEATURED_PER_VIEW, (index + 1) * FEATURED_PER_VIEW));
}
