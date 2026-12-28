import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";

import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";

const STEP_MS = 5_000;

/** The time to hold a move's age against: the end of the clock's step, so that none is shown past its two minutes. */
export function useServingClock(enabled: boolean): number | null {
  const now = useChartClock(STEP_MS, enabled);
  return now === null ? null : now + STEP_MS;
}

/** An answer opens its periods at the minute it is made, and is good for that minute. */
export const OPENS_SERVE_MS = 60_000;

/**
 * Whether the price a day ago still serves to measure a coin page's 24h move. It rolls every minute and is read about
 * once a minute, so waiting for the next read would leave the old move beside a new price: it serves up to two minutes
 * past `until`, for no price from after that. A page that was away, or cannot refresh it, stops at two minutes since
 * what the read says was so (`readAt`, on this device's clock like `now`: `readAsOf`): the open may since have moved to the other side of the price.
 */
export function dayOpenServes({ until, priceAsOf, readAt, now, forMs = PORTFOLIO_PRICE_MAX_AGE_MS }: Readonly<{ until: number; priceAsOf?: number | null; readAt: number; now: number | null; forMs?: number }>): boolean {
  return (priceAsOf ?? 0) < until + forMs && (now === null || now - readAt < forMs);
}
