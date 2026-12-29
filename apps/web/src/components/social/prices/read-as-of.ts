/** The longest a public answer waits before it gets here: 10 s at the origin, 30 s in a shared cache (`SOCIAL_PUBLIC_CACHE_CONTROL`: 10 s, and 20 s more while it is renewed) and 5 s on its way. */
const SHARED_ANSWER_MS = 45_000;

/**
 * When, on this device's clock, what an answer says was so: a server that was behind answers with older figures, and an
 * answer can have waited in a shared cache. Its own time says how long, as far as this device's clock is right: that is
 * believed for no more than caches keep one, and never makes the answer newer.
 */
export function readAsOf(answeredAt: number, asOf: Readonly<{ timestamp_ms?: number; lag_ms?: number }> | undefined): number {
  const told = answeredAt - (asOf?.lag_ms ?? 0);
  return Math.min(told, Math.max(asOf?.timestamp_ms ?? told, told - SHARED_ANSWER_MS));
}
