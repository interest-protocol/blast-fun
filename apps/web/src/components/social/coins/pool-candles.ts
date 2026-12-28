import type { QueryClient } from "@tanstack/react-query";

import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { atCheckpoint, openingCandles } from "#web/components/launchpad/blast-infra-browser.ts";
import { readChartPool, type ChartPoolRead } from "#web/components/launchpad/chart/chart-client.ts";
import { lastTradeUnpriced, type LastPrices } from "#web/components/launchpad/chart/chart-stream.ts";
import type { ChartHistory } from "#web/components/launchpad/chart/chart-history.ts";
import { chartKey, PRICE_HISTORY_UNAVAILABLE, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { PublicError } from "#web/lib/errors.ts";
import { shouldRetry } from "#web/lib/query/client.ts";
import { indexedPoolPolling, readIndexedPool } from "./indexed-pool-query.ts";

export const POOL_REFRESH_MS = 15_000;
/** The oldest candles a first view draws. */
export const EARLY_CANDLES_MS = 300_000;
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

/** When the chain stood where these candles end. */
export const candlesAt = (read: ChartPoolRead | undefined) => read?.section.provenance?.timestampMs ?? 0;
export const candlesAge = (read: ChartPoolRead) => Date.now() - candlesAt(read);

/** Candles an edge near the trader kept, or this tab from the coin's last visit, drawn while the read that replaces them is on its way. Nothing else reads them. */
export const earlyCandlesKey = (poolKey: string, controls: ChartControls) => ["pool-early-candles", poolKey, chartKey(controls)] as const;

/**
 * The first read of a pool nothing is drawn of. The edge may answer with candles up to five minutes old (Jose, 2026-12-27):
 * those go to `earlyCandlesKey`, and the answer is a read as fresh as any other.
 */
export async function readOpeningCandles(client: QueryClient, poolKey: string, controls: ChartControls, signal: AbortSignal): Promise<PoolCandles> {
  // Early candles still young enough may be drawn already, by a try of this read that failed or by the last visit. They
  // stay, and with them how far a read must reach before it takes their place or names a price.
  if (edgeCheckpoint(client, poolKey, controls) >= 0) return readPoolCandles(poolKey, controls, signal, null);
  const earlyKey = earlyCandlesKey(poolKey, controls);
  // Those of an earlier opening may be too old by now. Reset, not removed: a chart may be watching.
  client.getQueryCache().find({ queryKey: earlyKey })?.reset();
  let old = false;
  const read = await readPoolCandles(poolKey, controls, signal, null, (market) => openingCandles(market, () => { old = true; }));
  // The edge says when it answers with old candles. Their own time is checked too, in case it does not.
  const age = candlesAge(read);
  if (!old && age < POOL_REFRESH_MS) return read;
  // A chart opened meanwhile may have drawn newer ones, made from another size this tab holds: those stay.
  const reached = read.section.provenance?.checkpoint ?? -1;
  if (age < EARLY_CANDLES_MS && read.section.state === "available" && reached >= edgeCheckpoint(client, poolKey, controls)) client.setQueryData(earlyKey, read);
  return readPoolCandles(poolKey, controls, signal, null);
}

export const poolCandlesQuery = (poolKey: string, controls: ChartControls) => ({
  queryKey: poolCandlesKey(poolKey, controls),
  queryFn: ({ signal }: { signal: AbortSignal }) => readPoolCandles(poolKey, controls, signal, null),
  staleTime: POOL_REFRESH_MS,
});

/** What the pool's last chart in this tab knew as it closed: trades up to `seen`, some only from its stream, and its last price. */
type LeftPool = Readonly<{ at: number; seen: number; prices: LastPrices }>;
/** A read begun this long after the chart closed is newer than all it heard: the CDN keeps an ordinary read ten seconds. */
const LEFT_POOL_MS = 30_000;

/**
 * Kept outside the query cache, which a wallet switch replaces: the CDN can still answer the next chart with candles from
 * before the last price shown. Pools left longer ago go as the next one is left, here and below.
 */
const leftPools = new Map<string, LeftPool>();

/**
 * The pools whose newest trade had no price, or was only announced, when their last chart closed, or whose list of trades a
 * busy server said not to ask for yet, without the price. Kept for longer: only the stream says that a priced trade followed.
 */
const unpricedPools = new Map<string, LastPrices>();

const withoutPrice = ({ missing, seen, unpriced, pricedAt, announced, listed, findAfter }: LastPrices): LastPrices =>
  Object.assign(new Map(), { missing: new Map(missing), seen: new Map(seen), unpriced: new Map(unpriced), pricedAt: new Map(pricedAt), announced: new Map(announced), listed: new Map(listed), findAfter });

export function leavePool(poolKey: string, seen: number, prices: LastPrices): void {
  const now = Date.now();
  unpricedPools.set(poolKey, withoutPrice(prices));
  for (const [key, left] of unpricedPools) if (!lastTradeUnpriced(left, key) && (left.findAfter?.get(key) ?? 0) <= now) unpricedPools.delete(key);
  for (const [key, { at }] of leftPools) if (now - at >= LEFT_POOL_MS) leftPools.delete(key);
  leftPools.set(poolKey, { at: now, seen, prices });
}

export function leftPool(poolKey: string): LeftPool | undefined {
  const left = leftPools.get(poolKey);
  return left && Date.now() - left.at < LEFT_POOL_MS ? left : undefined;
}

/**
 * What the pool's next chart starts from. After a while only a newest trade without a price goes on, not a price: newer
 * candles leave that trade out too, so they never tell of it.
 */
export function pricesLeft(poolKey: string): LastPrices {
  const unpriced = unpricedPools.get(poolKey);
  // A copy: the chart's stream writes what it hears into it.
  return leftPool(poolKey)?.prices ?? (unpriced ? withoutPrice(unpriced) : new Map());
}

/**
 * What the edge's candles reach, of one size or of any: later reads must reach it too, whatever their size. -1 with none,
 * or none young enough to draw.
 */
export function edgeCheckpoint(client: QueryClient, poolKey: string, controls?: ChartControls): number {
  const reads = client.getQueriesData<ChartPoolRead>({ queryKey: controls ? earlyCandlesKey(poolKey, controls) : ["pool-early-candles", poolKey] });
  return Math.max(-1, ...reads.map(([, read]) => read && candlesAge(read) < EARLY_CANDLES_MS ? read.section.provenance?.checkpoint ?? -1 : -1));
}

/** A read of `controls` from a moment ago that neither the pool's last chart nor the edge had newer word than. */
export function currentPoolCandles(client: QueryClient, poolKey: string, controls: ChartControls): PoolCandles | undefined {
  const key = poolCandlesKey(poolKey, controls);
  const read = client.getQueryData<PoolCandles>(key);
  const left = leftPool(poolKey);
  if ((read?.section.provenance?.checkpoint ?? -1) < edgeCheckpoint(client, poolKey)) return undefined;
  if (!read || candlesAge(read) >= POOL_REFRESH_MS) return undefined;
  if (left && ((client.getQueryState(key)?.dataUpdatedAt ?? 0) <= left.at || (read.section.provenance?.checkpoint ?? -1) < left.seen)) return undefined;
  return read;
}

/** The refusal of a pool's last read, until the poll is due to ask again: no sooner than the server's `Retry-After`. */
export function poolReadRefusal(client: QueryClient, poolKey: string, controls: ChartControls): PublicError | undefined {
  const state = client.getQueryState(poolCandlesKey(poolKey, controls));
  if (state?.status !== "error" || !(state.error instanceof PublicError)) return undefined;
  if (state.error.httpStatus !== 429 && !state.error.retryAfterSeconds) return undefined;
  const wait = poolPolling.refetchInterval({ state });
  return wait !== false && state.errorUpdatedAt + wait > Date.now() ? state.error : undefined;
}

/** A pool a list named seconds ago may not be indexed yet, so "not found" is no lasting verdict on it. */
function forgetUnknownPool(client: QueryClient, queryKey: ReturnType<typeof poolCandlesKey>): void {
  const answered = client.getQueryCache().find({ queryKey });
  if (answered?.state.error instanceof PublicError && answered.state.error.httpStatus === 404) answered.reset();
}

/**
 * Starts a read the chart is about to ask for: the chart joins it on its way, or draws it once it is here. It retries as
 * the chart's own does. One that was refused is not asked for again until the chart itself asks. `opening`: for a chart
 * not on screen yet, which may start on early candles.
 */
export function warmPoolCandles(client: QueryClient, poolKey: string, controls: ChartControls, opening = false): void {
  const fresh = poolCandlesQuery(poolKey, controls);
  const held = opening && !currentPoolCandles(client, poolKey, controls) ? client.getQueryData<PoolCandles>(fresh.queryKey) : undefined;
  // The answer that takes their place in the cache can come from a server behind them: the newer candles stay drawn.
  if (held?.section.state === "available" && (held.section.provenance?.checkpoint ?? -1) >= edgeCheckpoint(client, poolKey, controls)) client.setQueryData(earlyCandlesKey(poolKey, controls), held);
  const query = opening && !client.getQueryData(fresh.queryKey)
    ? { ...fresh, queryFn: ({ signal }: { signal: AbortSignal }) => readOpeningCandles(client, poolKey, controls, signal) }
    : { ...fresh, staleTime: opening && !currentPoolCandles(client, poolKey, controls) ? 0 : fresh.staleTime };
  if (opening) forgetUnknownPool(client, query.queryKey);
  if (client.getQueryState(query.queryKey)?.status === "error") return;
  const read = client.prefetchQuery({ ...query, retry: shouldRetry, retryDelay: poolPolling.retryDelay });
  // A chart that joined this read asks once for itself.
  if (opening) void read.then(() => forgetUnknownPool(client, query.queryKey));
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
