import type { QueryClient } from "@tanstack/react-query";

import { atCheckpoint } from "#web/components/launchpad/blast-infra-browser.ts";
import { readChartPool, type ChartPoolRead } from "#web/components/launchpad/chart/chart-client.ts";
import type { ChartHistory } from "#web/components/launchpad/chart/chart-history.ts";
import { chartKey, PRICE_HISTORY_UNAVAILABLE, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { PublicError } from "#web/lib/errors.ts";
import { shouldRetry } from "#web/lib/query/client.ts";
import { indexedPoolPolling, readIndexedPool } from "./indexed-pool-query.ts";

export const POOL_REFRESH_MS = 15_000;
export const poolPolling = indexedPoolPolling(POOL_REFRESH_MS);

/** One pool's candles as the tab's query cache keeps them, for the next chart of the pool too. */
type PoolCandles = ChartPoolRead & Readonly<{ readAt: number; controls: ChartControls }>;

export const poolCandlesKey = (poolKey: string, controls: ChartControls) => ["pool-candles", poolKey, chartKey(controls)] as const;

export async function readPoolCandles(poolKey: string, controls: ChartControls, signal: AbortSignal, checkpoint: number | null): Promise<PoolCandles> {
  // Align the read clock so viewers with the same controls share relay URLs.
  const readAt = Math.floor(Date.now() / POOL_REFRESH_MS) * POOL_REFRESH_MS;
  const read = await readIndexedPool(PRICE_HISTORY_UNAVAILABLE, signal, (market) => readChartPool(poolKey, controls, atCheckpoint(market, checkpoint), readAt));
  if (read.section.state === "unavailable") throw new PublicError(PRICE_HISTORY_UNAVAILABLE, { code: "service_unavailable" });
  return { ...read, readAt, controls };
}

export const poolCandlesQuery = (poolKey: string, controls: ChartControls) => ({
  queryKey: poolCandlesKey(poolKey, controls),
  queryFn: ({ signal }: { signal: AbortSignal }) => readPoolCandles(poolKey, controls, signal, null),
  staleTime: POOL_REFRESH_MS,
});

/**
 * Starts a read the chart is about to ask for: the chart joins it on its way, or draws it once it is here. It retries as
 * the chart's own does. One that was refused is not asked for again until the chart itself asks.
 */
export function warmPoolCandles(client: QueryClient, poolKey: string, controls: ChartControls): void {
  const query = poolCandlesQuery(poolKey, controls);
  if (client.getQueryState(query.queryKey)?.status !== "error") void client.prefetchQuery({ ...query, retry: shouldRetry, retryDelay: poolPolling.retryDelay });
}

/** Adds what this tab has read of the pool to `history`, which keeps the newer page of each size. */
export function keepPoolCandles(client: QueryClient, poolKey: string, history: ChartHistory): void {
  for (const [, read] of client.getQueriesData<PoolCandles>({ queryKey: ["pool-candles", poolKey] })) {
    if (read) history.keep(poolKey, read.controls, read.section, read.readAt);
  }
}

/** Candles that may miss trades: drawn at once, marked as refreshing, and never the source of a price. */
export function refreshingRead(read: ChartPoolRead): ChartPoolRead {
  return read.section.state === "available" ? { ...read, section: { ...read.section, state: "stale", reason: "refreshing-snapshot" } } : read;
}
