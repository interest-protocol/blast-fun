import type { ReceiptPage, RoutedHistory } from "@blast/core/web/contracts/routed-trades.ts";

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

// Only validated continuations belong here. A new cutoff always reads a fresh
// head. Its exact next token (including a dense event cursor) proves the join.
const recent = new WeakMap<object, Map<string, { page: RoutedHistory; at: number }>>();
const TTL = 15 * 60_000;
const PAGE_LIMIT = 64;
const EVENT_LIMIT = 8_000;

export function clearHistory(client: object) {
  recent.delete(client);
}

function remember(client: object, before: string | null, page: RoutedHistory, now: number) {
  const saved = recent.get(client) ?? new Map<string, { page: RoutedHistory; at: number }>();
  if (!before) return saved;
  saved.delete(before);
  saved.set(before, { page, at: now });
  let events = 0;
  let count = 0;
  for (const [cursor, entry] of [...saved].reverse()) {
    events += entry.page.trades.length + entry.page.skipped;
    if (++count > PAGE_LIMIT || events > EVENT_LIMIT || now - entry.at >= TTL) saved.delete(cursor);
  }
  recent.set(client, saved);
  return saved;
}

/** Assemble a local view only. Never store the combined result as a server page
 * or renew the age of an older receipt. No local storage or background reads. */
export function joinHistory(client: object, before: string | null, page: ReceiptPage, now = Date.now()): ReceiptPage {
  if (page.scope !== "single_router_history") return page;
  const saved = remember(client, before, page, now);
  const seen = new Set([before]);
  const result = { ...page, trades: [...page.trades] };
  const digests = new Set(page.trades.map(t => t.digest));
  while (result.next && !seen.has(result.next)) {
    const hit = saved.get(result.next);
    if (!hit || hit.at > now || now - hit.at >= TTL) break;
    const older = hit.page;
    const last = result.trades.at(-1);
    if (older.address !== page.address || older.through !== Number(result.next.split(".")[1]) ||
        older.through > page.through || (older.next && seen.has(older.next)) ||
        older.trades.some(t => t.payer !== page.address || digests.has(t.digest) ||
          t.checkpoint > (last?.checkpoint ?? page.through) || (last && Date.parse(t.timestamp) > Date.parse(last.timestamp)))) break;
    seen.add(result.next);
    for (const trade of older.trades) digests.add(trade.digest);
    result.trades.push(...older.trades);
    result.skipped += older.skipped;
    result.next = older.next;
  }
  return result;
}
