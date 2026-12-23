import type { HomeCoinMarket } from "@blast/core/web/contracts/coin-market.ts";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { useChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";

/** The key a presale's pool is charted and its trades are listed under; null for a venue the indexer cannot key. */
export function chartedPoolKey(pool: HomeCoinMarket["pool"] | undefined): VenuePoolKey | null {
  if (!pool) return null;
  const key = `${pool.venue}:${pool.id}`;
  return MIGRATOR_POOL_KEY.test(key) ? key as VenuePoolKey : null;
}

/** The chart's price or confirmed absence must cover the pool's latest known change. */
export function usePresalePoolRead(pool: HomeCoinMarket["pool"] | undefined) {
  const read = useChartPriceRead(chartedPoolKey(pool));
  const confirmedAt = read?.provenance.timestampMs;
  // Consecutive checkpoints can share a timestamp. Require proof past the last pool mutation.
  return pool && confirmedAt != null && confirmedAt > pool.as_of_ms ? read : null;
}
