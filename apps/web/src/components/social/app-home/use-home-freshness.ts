import { useServiceNotice } from "#web/components/blast-ui/service-notices.ts";
import { DELAY_DETAIL, delayLead, isFeedDelayed } from "../feed-format.ts";
import type { AsOf } from "@blast/core/web/contracts/items.ts";

export function useHomeFreshness(source: string, stamp: AsOf | null | undefined, refreshFailed = false, active = true) {
  useServiceNotice(active && refreshFailed ? source + " could not refresh. Showing the last available data." : null);
  useServiceNotice(active && stamp && isFeedDelayed(stamp) ? source + " · " + delayLead(stamp.lag_ms) + " " + DELAY_DETAIL : null);
}

export function useTrendingFreshness(page: { rankStale: boolean; data?: { as_of: AsOf }; failed: boolean; retry?: () => void; compact: readonly unknown[] }) {
  useHomeFreshness("Trending", page.data?.as_of, !!page.data && !!page.retry);
  const failure = page.compact.length ? "Live rankings. Market details unavailable." : "Trending unavailable";
  useServiceNotice(page.rankStale ? "Showing last available rankings" : page.failed ? failure : null);
}
