import { useMemo } from "react";
import type { HomeCoinMarket } from "@blast/core/web/contracts/coin-market.ts";
import { useChartPriceRead, type ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { chartedPoolKey } from "#web/components/launchpad/coin/coin-chart-options.ts";

type PoolChange = Pick<NonNullable<HomeCoinMarket["pool"]>, "as_of_ms" | "price">;

/**
 * The chart's price or confirmed absence, held to the pool's latest known change. A price that does not cover that
 * change stays on screen, marked behind, rather than blank; an absence that does not is no answer. A pool also changes
 * without a trade: there its own price, read with the change, confirms the chart's when they are the same.
 */
export function heldToPool(read: ChartPriceRead | null, pool: PoolChange | null | undefined): ChartPriceRead | null {
  if (!read || !pool) return null;
  if (read.price === null && read.retained) return null;
  const confirmedAt = read.provenance.timestampMs;
  // Consecutive checkpoints can share a timestamp. Require proof past the last pool mutation.
  if (confirmedAt != null && confirmedAt > pool.as_of_ms) return read;
  if (read.price === null) return null;
  // The chart's own mark stays on a price that matches.
  return read.price === pool.price ? read : { ...read, behindFence: true };
}

export function usePresalePoolRead(pool: HomeCoinMarket["pool"] | undefined): ChartPriceRead | null {
  const read = useChartPriceRead(chartedPoolKey(pool));
  return useMemo(() => heldToPool(read, pool), [read, pool]);
}

/**
 * The read the delay warning judges. A pool with no trade since its last change is up to date, though nothing proves
 * its price past that change, so the chart's own mark counts there. A price from before the change is late.
 */
export const presaleDelayRead = (chart: ChartPriceRead | null, held: ChartPriceRead | null, changedAt: number | undefined): ChartPriceRead | null =>
  chart !== null && chart.provenance.timestampMs === changedAt ? chart : held;
