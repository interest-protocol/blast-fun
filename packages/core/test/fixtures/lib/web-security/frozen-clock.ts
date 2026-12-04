/**
 * A rate-limiter clock stopped at one instant, for tests that count requests up to a limit.
 *
 * Limiter windows are fixed and start on multiples of their length since the epoch
 * (`countedWindows`), so on the real clock a test whose requests cross a boundary starts a new,
 * empty window halfway and the request past the limit is allowed. On 2026-12-04 the onboarding
 * test ran from 12:39:59.99 to 12:40:00.41 and its 31st request in a 30-per-10-minutes window
 * got 200. One instant keeps every request of a test in the same window.
 */
export function frozenClock(at: Date = new Date()): () => Date {
  const instant = new Date(at);
  return () => new Date(instant);
}
