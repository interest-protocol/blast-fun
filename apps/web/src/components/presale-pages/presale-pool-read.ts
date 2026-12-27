import { useMemo } from "react";
import type { HomeCoinMarket } from "@blast/core/web/contracts/coin-market.ts";
import { useChartPriceRead, type ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { chartedPoolKey } from "#web/components/launchpad/coin/coin-chart-options.ts";

/**
 * The chart's price or confirmed absence, held to the pool's latest known change. A price that does not cover that
 * change stays on screen, marked behind, rather than blank; an absence that does not is no answer.
 */
export function usePresalePoolRead(pool: HomeCoinMarket["pool"] | undefined): ChartPriceRead | null {
  const read = useChartPriceRead(chartedPoolKey(pool));
  const changedAt = pool?.as_of_ms;
  return useMemo(() => {
    if (!read || changedAt === undefined) return null;
    if (read.price === null && read.retained) return null;
    const confirmedAt = read.provenance.timestampMs;
    // Consecutive checkpoints can share a timestamp. Require proof past the last pool mutation.
    if (confirmedAt != null && confirmedAt > changedAt) return read;
    return read.price === null ? null : { ...read, behindFence: true };
  }, [read, changedAt]);
}

/**
 * The read the delay warning and the order ticket judge. A pool with no trade since its last change is up to date,
 * though nothing proves its price past that change, so the chart's own mark counts there. A price from before the
 * change is late. An order reads the pool on Sui once more before it is signed.
 */
export const presaleDelayRead = (chart: ChartPriceRead | null, held: ChartPriceRead | null, changedAt: number | undefined): ChartPriceRead | null =>
  chart !== null && chart.provenance.timestampMs === changedAt ? chart : held;
