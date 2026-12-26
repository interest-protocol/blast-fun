import type { HomeCoinMarket } from "@blast/core/web/contracts/coin-market.ts";
import { useChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { chartedPoolKey } from "#web/components/launchpad/coin/coin-chart-options.ts";

/** The chart's price or confirmed absence must cover the pool's latest known change. */
export function usePresalePoolRead(pool: HomeCoinMarket["pool"] | undefined) {
  const read = useChartPriceRead(chartedPoolKey(pool));
  const confirmedAt = read?.provenance.timestampMs;
  // Consecutive checkpoints can share a timestamp. Require proof past the last pool mutation.
  return pool && confirmedAt != null && confirmedAt > pool.as_of_ms ? read : null;
}
