import { SOCIAL_FEED_DELAYED_LAG_MS } from "@blast/core/web/contracts/feed.ts";
import type { AsOf } from "@blast/core/web/contracts/items.ts";

/**
 * The feed's delay rule. Amounts, prices and times are the shell's
 * (`blast-ui/format.ts`); post formats are `post/post-format.ts`.
 */

/** Whether a screen should say its live data is behind (`delayLead`, `DELAY_DETAIL`): the slowest pipeline is over 60 s behind. */
export function isFeedDelayed(asOf: AsOf | null | undefined): boolean {
  return (asOf?.lag_ms ?? 0) > SOCIAL_FEED_DELAYED_LAG_MS;
}

/** How far behind the live data is. Every delay notice says this, then `DELAY_DETAIL`. */
export function delayLead(lagMs: number): string {
  return `Live data is ${Math.round(lagMs / 60_000)} min behind.`;
}

/** What a delay means for the figures on screen: they may be old, so no notice may call them accurate. */
export const DELAY_DETAIL = "Prices, rankings and recent trades may be out of date.";
