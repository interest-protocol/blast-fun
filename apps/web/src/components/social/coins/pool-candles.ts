import type { QueryClient } from "@tanstack/react-query";

import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { atCheckpoint, openingCandles } from "#web/components/launchpad/blast-infra-browser.ts";
import { readChartPool, type ChartPoolRead } from "#web/components/launchpad/chart/chart-client.ts";
import type { ChartHistory } from "#web/components/launchpad/chart/chart-history.ts";
import { chartKey, PRICE_HISTORY_UNAVAILABLE, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { PublicError } from "#web/lib/errors.ts";
import { shouldRetry } from "#web/lib/query/client.ts";
import { indexedPoolPolling, readIndexedPool } from "./indexed-pool-query.ts";

export const POOL_REFRESH_MS = 15_000;
/** The oldest candles a first view draws. */
const EARLY_CANDLES_MS = 300_000;
export const poolPolling = indexedPoolPolling(POOL_REFRESH_MS);

/** One pool's candles as the tab's query cache keeps them, for the next chart of the pool too. */
type PoolCandles = ChartPoolRead & Readonly<{ readAt: number; controls: ChartControls }>;

export const poolCandlesKey = (poolKey: string, controls: ChartControls) => ["pool-candles", poolKey, chartKey(controls)] as const;

export async function readPoolCandles(poolKey: string, controls: ChartControls, signal: AbortSignal, checkpoint: number | null, ask = (market: MarketDataDependencies) => atCheckpoint(market, checkpoint)): Promise<PoolCandles> {
  // Align the read clock so viewers with the same controls share relay URLs.
  const readAt = Math.floor(Date.now() / POOL_REFRESH_MS) * POOL_REFRESH_MS;
  const read = await readIndexedPool(PRICE_HISTORY_UNAVAILABLE, signal, (market) => readChartPool(poolKey, controls, ask(market), readAt));
  if (read.section.state === "unavailable") throw new PublicError(PRICE_HISTORY_UNAVAILABLE, { code: "service_unavailable" });
  return { ...read, readAt, controls };
}

/** Candles an edge near the trader kept, drawn while the read that replaces them is on its way. Nothing else reads them. */
export const earlyCandlesKey = (poolKey: string, controls: ChartControls) => ["pool-early-candles", poolKey, chartKey(controls)] as const;

/**
 * The first read of a pool nothing is drawn of. The edge may answer with candles up to five minutes old (Jose, 2026-12-27):
 * those go to `earlyCandlesKey`, and the answer is a read as fresh as any other.
 */
export async function readOpeningCandles(client: QueryClient, poolKey: string, controls: ChartControls, signal: AbortSignal): Promise<PoolCandles> {
  const earlyKey = earlyCandlesKey(poolKey, controls);
  // Those of an earlier opening may be too old by now. Reset, not removed: a chart may be watching.
  client.getQueryCache().find({ queryKey: earlyKey })?.reset();
  let old = false;
  const read = await readPoolCandles(poolKey, controls, signal, null, (market) => openingCandles(market, () => { old = true; }));
  // The edge says when it answers with old candles. Their own time is checked too, in case it does not.
  const age = Date.now() - (read.section.provenance?.timestampMs ?? 0);
  if (!old && age < POOL_REFRESH_MS) return read;
  if (age < EARLY_CANDLES_MS) client.setQueryData(earlyKey, read);
  return readPoolCandles(poolKey, controls, signal, null);
}

export const poolCandlesQuery = (poolKey: string, controls: ChartControls) => ({
  queryKey: poolCandlesKey(poolKey, controls),
  queryFn: ({ signal }: { signal: AbortSignal }) => readPoolCandles(poolKey, controls, signal, null),
  staleTime: POOL_REFRESH_MS,
});

const leftPoolKey = (poolKey: string) => ["pool-left", poolKey] as const;

/** A chart of the pool closed having heard of trades up to `seen`, some of them only from its stream. */
export function leavePool(client: QueryClient, poolKey: string, seen: number): void {
  client.setQueryData(leftPoolKey(poolKey), { at: Date.now(), seen });
}

/** A read of `controls` from a moment ago that the pool's last chart had no newer word than. */
export function currentPoolCandles(client: QueryClient, poolKey: string, controls: ChartControls): PoolCandles | undefined {
  const key = poolCandlesKey(poolKey, controls);
  const read = client.getQueryData<PoolCandles>(key);
  const left = client.getQueryData<{ at: number; seen: number }>(leftPoolKey(poolKey));
  if (!read || Date.now() - (read.section.provenance?.timestampMs ?? 0) >= POOL_REFRESH_MS) return undefined;
  if (left && ((client.getQueryState(key)?.dataUpdatedAt ?? 0) <= left.at || (read.section.provenance?.checkpoint ?? -1) < left.seen)) return undefined;
  return read;
}

/** The refusal of a pool's last read while the wait the server asked for is not over. */
export function poolReadRefusal(client: QueryClient, poolKey: string, controls: ChartControls): PublicError | undefined {
  const state = client.getQueryState(poolCandlesKey(poolKey, controls));
  if (state?.status !== "error" || !(state.error instanceof PublicError)) return undefined;
  return state.errorUpdatedAt + (state.error.retryAfterSeconds ?? 0) * 1_000 > Date.now() ? state.error : undefined;
}

/**
 * Starts a read the chart is about to ask for: the chart joins it on its way, or draws it once it is here. It retries as
 * the chart's own does. One that was refused is not asked for again until the chart itself asks. `opening`: for a chart
 * not on screen yet, which may start on early candles.
 */
export function warmPoolCandles(client: QueryClient, poolKey: string, controls: ChartControls, opening = false): void {
  const fresh = poolCandlesQuery(poolKey, controls);
  const query = opening && !client.getQueryData(fresh.queryKey)
    ? { ...fresh, queryFn: ({ signal }: { signal: AbortSignal }) => readOpeningCandles(client, poolKey, controls, signal) }
    : { ...fresh, staleTime: opening && !currentPoolCandles(client, poolKey, controls) ? 0 : fresh.staleTime };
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
