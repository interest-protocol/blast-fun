/**
 * A rate-limiter clock stopped at one instant, for a test that counts requests up to a limit.
 *
 * Limiter windows are fixed and start on multiples of their length since the epoch
 * (`countedWindows`). On the real clock, a test whose requests cross a boundary starts a new,
 * empty window halfway, and the request past the limit is allowed. Share one clock between
 * limiters that count in the same table. Use it for per-test limiters only: a long-lived
 * fixture server on a frozen clock never rolls its windows and refuses forever once full.
 */
export function frozenClock(at: Date = new Date()): () => Date {
  const instant = new Date(at);
  return () => new Date(instant);
}
