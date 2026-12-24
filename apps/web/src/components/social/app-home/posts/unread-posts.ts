/*
 * The Posts tab's dot: whether anything has been posted since this device last read Posts.
 *
 * The watermark is the time the reader last had Posts open, kept per device in `localStorage`
 * beside the other `blast.*` choices. A device that has never opened Posts has no watermark, so
 * nothing is unread and nothing is asked of the server: a first visit costs no request at all.
 */

export const POSTS_SEEN_KEY = "blast.postsSeenAt";

/** The least time between two asks, so returning to the tab a dozen times asks once. */
export const UNREAD_POSTS_GAP_MS = 5 * 60_000;

export type SeenStorage = Pick<Storage, "getItem" | "setItem">;

/** The moment this device last read Posts, in epoch ms; null where it never has, or the value is not one. */
export function readPostsSeen(store: SeenStorage | null): number | null {
  let raw: string | null = null;
  try {
    raw = store?.getItem(POSTS_SEEN_KEY) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Holds the moment Posts was read. A storage that refuses the write changes nothing a reader sees. */
export function writePostsSeen(store: SeenStorage | null, atMs: number): void {
  try {
    store?.setItem(POSTS_SEEN_KEY, String(Math.floor(atMs)));
  } catch { /* A private window refuses writes; the dot then lasts the page's life. */ }
}

/**
 * Whether to ask the server now. Never while Posts is the tab being read (the dot is off anyway),
 * never without a watermark to count from, and at most once per `UNREAD_POSTS_GAP_MS`.
 */
export function shouldAsk(seen: number | null, active: boolean, askedAt: number | null, nowMs: number): boolean {
  if (active || seen === null) return false;
  return askedAt === null || nowMs - askedAt >= UNREAD_POSTS_GAP_MS;
}
