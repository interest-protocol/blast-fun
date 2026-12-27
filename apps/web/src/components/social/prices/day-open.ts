import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";

/**
 * Whether the price a day ago still serves to measure a coin page's 24h move. It rolls every minute and is read about
 * once a minute, so waiting for the next read would leave the old move beside a new price: it serves up to two minutes
 * past `until`, for no price from after that. A page that was away, or cannot refresh it, stops at two minutes since
 * the read (`readAt`, on this device's clock like `now`): the open may since have moved to the other side of the price.
 */
export function dayOpenServes({ until, priceAsOf, readAt, now }: Readonly<{ until: number; priceAsOf?: number | null; readAt: number; now: number | null }>): boolean {
  return (priceAsOf ?? 0) < until + PORTFOLIO_PRICE_MAX_AGE_MS && (now === null || now - readAt < PORTFOLIO_PRICE_MAX_AGE_MS);
}
