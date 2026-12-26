import { countWords } from "@blast/core/lib/format.ts";
import type { HomeCoin, HomeTrendingWindow } from "@blast/core/web/contracts/home.ts";

/** Each window as said aloud: "Trending coins, 5 minutes", "No trades in the last 1 minute". */
export const SPOKEN_WINDOW: Readonly<Record<HomeTrendingWindow, string>> = { "1m": "1 minute", "5m": "5 minutes", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };

/** "24 hours" → "24h", "less than 10 minutes" → "<10m", "about 1 hour" → "~1h": a period beside its figure. */
export function shortPeriod(period: string = SPOKEN_WINDOW["24h"]): string {
  return period.replace(/^less than /, "<").replace(/^about /, "~").replace(/ minutes?/, "m").replace(/ hours?/, "h").replace(/ days?/, "d");
}

const HOUR = 3_600_000;

/**
 * In whole hours, except where that would read as a window Home names (1m, 5m, 1h, 6h): "3 hours", but
 * "about 1 hour", "1 hour 55 minutes" and "less than 10 minutes".
 */
function elapsed(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 10) return "less than 10 minutes";
  if (minutes < 60) return countWords(minutes, "minute", "minutes");
  const hours = Math.min(24, Math.floor(minutes / 60));
  const whole = countWords(hours, "hour", "hours");
  const rest = minutes % 60;
  if (hours !== 1 && hours !== 6) return whole;
  return rest > 0 ? `${whole} ${countWords(rest, "minute", "minutes")}` : `about ${whole}`;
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

/** "3h" when a move over `window` covers less than the window says, for the figure to show beside itself. */
export function shorterPeriod(coin: Parameters<typeof movePeriod>[0], window: HomeTrendingWindow, nowMs: number): string | undefined {
  const covered = movePeriod(coin, window, nowMs);
  return covered === SPOKEN_WINDOW[window] ? undefined : shortPeriod(covered);
}
