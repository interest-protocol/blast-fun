import type { HomeCoin, HomeTrendingWindow } from "@blast/core/web/contracts/home.ts";

/** Each window as said aloud: "Trending coins, 5 minutes", "No trades in the last 1 minute". */
export const SPOKEN_WINDOW: Readonly<Record<HomeTrendingWindow, string>> = { "1m": "1 minute", "5m": "5 minutes", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };

/** The period of a day's move that starts at the first price we recorded, not a day back. */
export const SINCE_FIRST_PRICE = "since first price";

/** "over 24 hours", "in 24 hours", or "since first price", which needs no word before it. */
export function overPeriod(period: string = SPOKEN_WINDOW["24h"], word: "over" | "in" = "over"): string {
  return period === SINCE_FIRST_PRICE ? period : `${word} ${period}`;
}

/**
 * Whether a coin's 24h move covers less than its last day: an older coin we started to record today.
 * A coin launched today keeps "24h", since that is its whole life.
 */
export function isPartialDay(coin: Pick<HomeCoin, "change_24h_from_ms" | "launched_ms">): boolean {
  const from = coin.change_24h_from_ms;
  return from != null && (coin.launched_ms == null || from - coin.launched_ms >= 86_400_000);
}

/** The period a move over `window` really covers. */
export function movePeriod(coin: Parameters<typeof isPartialDay>[0], window: HomeTrendingWindow): string {
  return window === "24h" && isPartialDay(coin) ? SINCE_FIRST_PRICE : SPOKEN_WINDOW[window];
}
