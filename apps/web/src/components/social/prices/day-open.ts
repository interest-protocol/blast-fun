import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";

import { pollInterval } from "#web/lib/query/polling.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";

const STEP_MS = 5_000;

/** The time to hold a move's age against: the end of the clock's step, so that none is shown past its two minutes. */
export function useServingClock(enabled: boolean): number | null {
  const now = useChartClock(STEP_MS, enabled);
  return now === null ? null : now + STEP_MS;
}

/** An answer opens its periods at the minute it is made, and is good for that minute. */
export const OPENS_SERVE_MS = 60_000;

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

/** An answer's opens age out two minutes after `readAsOf`, on a clock of `STEP_MS`: the next answer has this long before that to be asked for and to come. */
const RENEW_MS = STEP_MS + 3_000;
const MIN_POLL_MS = 30_000;

/** The opens' timer: every 90 s, or sooner where the answer was old when it came, so that the next one is here before it ends. */
export function opensPoll(query: Parameters<typeof pollInterval>[1] & Readonly<{ state: Readonly<{ status: string; data?: Readonly<{ asOf: Parameters<typeof readAsOf>[1] }> }> }>): number {
  const { status, data, dataUpdatedAt } = query.state;
  if (status === "error") return pollInterval(15_000, query);
  const poll = pollInterval(90_000, query);
  const left = readAsOf(dataUpdatedAt, data?.asOf) + PORTFOLIO_PRICE_MAX_AGE_MS - RENEW_MS - dataUpdatedAt;
  // A server that far behind has nothing newer to say for a while.
  return left > 0 ? Math.min(poll, Math.max(MIN_POLL_MS, left)) : poll;
}

/**
 * Whether the price a day ago still serves to measure a coin page's 24h move. It rolls every minute and is read about
 * once a minute, so waiting for the next read would leave the old move beside a new price: it serves up to two minutes
 * past `until`, for no price from after that. A page that was away, or cannot refresh it, stops at two minutes since
 * what the read says was so (`readAt`, on this device's clock like `now`: `readAsOf`): the open may since have moved to the other side of the price.
 */
export function dayOpenServes({ until, priceAsOf, readAt, now }: Readonly<{ until: number; priceAsOf?: number | null; readAt: number; now: number | null }>): boolean {
  return (priceAsOf ?? 0) < until + PORTFOLIO_PRICE_MAX_AGE_MS && (now === null || now - readAt < PORTFOLIO_PRICE_MAX_AGE_MS);
}
