import { PublicError } from "#web/lib/errors.ts";

/**
 * Spreads a repeating read over a 20% window, so tabs that loaded together
 * (after a deploy, every open tab reloads at once) drift apart instead of
 * reaching the server in step. The offset is the millisecond of `at`: it
 * differs between tabs and between rounds, yet stays the same for one `at`.
 * That matters because TanStack recomputes `refetchInterval` on every render
 * and restarts its timer when the value changes: a fresh random number would
 * push a busy screen's poll back forever.
 */
export function spreadMs(baseMs: number, at: number, from = 1, width = 0.2): number {
  return Math.round(baseMs * (from + width * ((((at % 1_000) + 1_000) % 1_000) / 1_000)));
}

export type AnsweredQuery = Readonly<{ state: Readonly<{ dataUpdatedAt: number; errorUpdatedAt: number; dataUpdateCount: number; errorUpdateCount: number; error?: unknown }> }>;

/**
 * A `refetchInterval` of `baseMs`, spread by when the query last answered.
 * While a query has at most one answer and it succeeded (a seeded query gets
 * this twice), the next read lands anywhere in 20–120% of the period, so tabs
 * that all loaded at one deploy spread over a whole period instead of a fifth
 * of one. Later reads, and any read after a failure, wait 100–120%, so a busy
 * backend is never asked again sooner. A wait the server named is kept even when it is longer.
 */
export function pollInterval(baseMs: number, query: AnsweredQuery): number {
  const { dataUpdatedAt, errorUpdatedAt, dataUpdateCount, errorUpdateCount, error } = query.state;
  const at = Math.max(dataUpdatedAt, errorUpdatedAt);
  if (error instanceof PublicError && error.retryAfterSeconds) return Math.max(spreadMs(baseMs, at), error.retryAfterSeconds * 1_000);
  return dataUpdateCount + errorUpdateCount <= 1 && dataUpdatedAt >= errorUpdatedAt ? spreadMs(baseMs, at, 0.2, 1) : spreadMs(baseMs, at);
}

/** The least time between an answer and a read on return: an answer can arrive already expired, and tabs are switched fast. */
const RETURN_READ_MS = 5_000;

/**
 * A `refetchOnWindowFocus` for a polled read: its timer rests while the tab is hidden, so without it an old answer
 * stands for up to a whole period after the return. Never within 5 s of the last answer, and after a failed read the
 * poll decides, so a server's wait is kept.
 */
export function readOnReturn({ state }: Readonly<{ state: Pick<AnsweredQuery["state"], "dataUpdatedAt" | "errorUpdatedAt"> }>): boolean {
  return state.errorUpdatedAt <= state.dataUpdatedAt && Date.now() - state.dataUpdatedAt >= RETURN_READ_MS;
}
