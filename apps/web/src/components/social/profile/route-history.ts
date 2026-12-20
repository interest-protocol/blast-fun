import type { ReceiptPage } from "@blast/core/web/contracts/routed-trades.ts";

export const ROUTE_PAGE_CAP = 120;
// Leave room in the shared portfolio allowance (60 reads/minute per IP).
const LEGACY_DELAY_MS = 1500;
const START_INTERVAL_MS = 550;
const READS_PER_MINUTE = 40;
type Pages = readonly ReceiptPage[];

export function reachedDate(pages: Pages, start: number) {
  return pages.some(page => page.trades.some(trade => Date.parse(trade.timestamp) <= start));
}

// Wait for foreground visibility between reads. Never restart a stopped batch,
// refetch successful pages or issue background reads while the tab is hidden.
function waitForSlot(signal: AbortSignal, delay: number) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>(resolve => {
    const finish = () => {
      if (!signal.aborted && document.hidden) return;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", finish);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(() => {
      document.addEventListener("visibilitychange", finish);
      finish();
    }, delay);
    signal.addEventListener("abort", finish, { once: true });
  });
}

// All fast requests in a mounted wallet share a rolling start budget, including
// the initial selection, manual steps, period changes and resumed batches.
export async function reserveHistoryRead(starts: number[], signal: AbortSignal, wait = waitForSlot) {
  for (;;) {
    signal.throwIfAborted();
    const now = Date.now();
    const minute = starts.at(-READS_PER_MINUTE);
    const delay = Math.max(0, (starts.at(-1) ?? 0) + START_INTERVAL_MS - now, minute == null ? 0 : minute + 60_001 - now);
    if (!delay && !document.hidden) {
      starts.push(now);
      if (starts.length > READS_PER_MINUTE) starts.shift();
      return;
    }
    await wait(signal, delay);
  }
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
    const last = pages.at(-1)!;
    await wait(signal, last.scope === "single_router_history" ? 0 : LEGACY_DELAY_MS);
    if (signal.aborted) return "paused";
    const result = await next();
    if (signal.aborted) return "paused";
    if (!result || result.length !== pages.length + 1) return "failed";
    pages = result;
  }
  return "limit";
}
