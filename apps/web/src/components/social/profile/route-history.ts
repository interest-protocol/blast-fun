import type { RoutedTrades } from "@blast/core/web/contracts/routed-trades.ts";

export const ROUTE_PAGE_CAP = 120;
// Leave room in the shared portfolio allowance (60 reads/minute per IP).
const PAGE_DELAY_MS = 1500;
type Pages = readonly RoutedTrades[];

export function reachedDate(pages: Pages, start: number) {
  return pages.some(page => page.trades.some(trade => Date.parse(trade.timestamp) <= start));
}

function waitForSlot(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, PAGE_DELAY_MS);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/** Only an explicit user action can start a batch. React Query owns all pages
 * and cursor state. Never restart at the newest page after an interrupted read. */
export async function loadRouteHistory(initial: Pages, start: number, signal: AbortSignal,
  next: () => Promise<Pages | undefined>, wait = waitForSlot) {
  let pages = initial;
  const seen = new Set(initial.slice(0, -1).map(page => page.next));
  for (let i = 0; i < ROUTE_PAGE_CAP; i++) {
    const cursor = pages.at(-1)?.next;
    if (!cursor || reachedDate(pages, start)) return "ended";
    if (seen.has(cursor)) return "stalled";
    seen.add(cursor);
    if (signal.aborted) return "paused";
    await wait(signal);
    if (signal.aborted) return "paused";
    const result = await next();
    if (signal.aborted) return "paused";
    if (!result || result.length !== pages.length + 1) return "failed";
    pages = result;
  }
  return "limit";
}
