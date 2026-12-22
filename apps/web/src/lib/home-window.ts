import { countWords } from "@blast/core/lib/format.ts";
import type { HomeCoin, HomeTrendingWindow } from "@blast/core/web/contracts/home.ts";

/** Each window as said aloud: "Trending coins, 5 minutes", "No trades in the last 1 minute". */
export const SPOKEN_WINDOW: Readonly<Record<HomeTrendingWindow, string>> = { "1m": "1 minute", "5m": "5 minutes", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };

/** "24 hours" → "24h", "5 minutes" → "5m": a period beside its figure. */
export function shortPeriod(period: string = SPOKEN_WINDOW["24h"]): string {
  return period.replace(/ minutes?$/, "m").replace(/ hours?$/, "h").replace(/ days?$/, "d");
}

const HOUR = 3_600_000;

function elapsed(ms: number): string {
  const hours = Math.min(24, Math.floor(ms / HOUR));
  return hours > 0 ? countWords(hours, "hour", "hours") : countWords(Math.max(1, Math.floor(ms / 60_000)), "minute", "minutes");
}

/**
 * What a move over `window` really covers. An older coin we began to record today has less than a day behind its 24h
 * move: "3 hours". A coin launched today keeps "24 hours", since that is its whole life.
 */
export function movePeriod(coin: Pick<HomeCoin, "change_24h_from_ms" | "launched_ms">, window: HomeTrendingWindow, nowMs: number): string {
  const from = coin.change_24h_from_ms;
  const shorter = window === "24h" && from != null && (coin.launched_ms == null || from - coin.launched_ms >= 24 * HOUR);
  return shorter ? elapsed(nowMs - from) : SPOKEN_WINDOW[window];
}
