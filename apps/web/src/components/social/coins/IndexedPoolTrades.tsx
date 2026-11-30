"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { useQueries, type QueryClient } from "@tanstack/react-query";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { readPoolTrades } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { RECENT_TRADES_LIMIT } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { TradeList, TradeListSkeleton, type ActivityUnits, type TradeQuoteUnits } from "#web/components/launchpad/activity/ActivityView.tsx";
import { usePublishWalletTrades } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { venueTradeRow, type VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { atCheckpoint } from "#web/components/launchpad/blast-infra-browser.ts";
import { LIVE_POLL_MS } from "#web/components/launchpad/use-market-poll.ts";
import { cursorCheckpoint, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useLiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { retryDelay, shouldRetry } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { indexedPoolPolling, readIndexedPool } from "./indexed-pool-query.ts";
import { followPoolTrades, newestRead, poolRefetchInterval, poolTradesKey, POOL_TRADES_LOOKBACK, withLiveRows, type PoolTradesRead } from "./indexed-pool-live.ts";

import { coinSwapRow, coinSwapUnits, coveredCheckpoint, type SharedCoinTape } from "./use-shared-coin-tape.ts";

const UNAVAILABLE = "Trades couldn’t load";
const NO_TRADES: readonly ActivityRow[] = [];
const NO_STREAMED_TRADES: ReadonlyMap<VenuePoolKey, readonly ActivityRow[]> = new Map();

type TradeView = Readonly<{ rows: readonly ActivityRow[]; quotes?: ReadonlyMap<string, TradeQuoteUnits> }>;

/** One pool's newest swaps; `at`: a checkpoint the read must reach (the pool's stream fence), or null for a poll. */
async function readRecentPoolTrades(poolKey: VenuePoolKey, signal: AbortSignal, at: number | null): Promise<PoolTradesRead> {
  const read = await readIndexedPool(UNAVAILABLE, signal, (market) => readPoolTrades(poolKey, { limit: POOL_TRADES_LOOKBACK }, atCheckpoint(market, at)));
  if (read.status === "unavailable" || read.data.kind === "refused") throw new PublicError(UNAVAILABLE, { code: "service_unavailable" });
  return {
    stale: read.status === "stale",
    rows: read.data.value.trades.filter((trade) => !trade.coinSwapAlternate).map((trade) => venueTradeRow(trade, poolKey)),
    checkpoint: read.provenance.checkpoint,
  };
}

/**
 * The live screen's trades, pool by pool: each trade the tab's stream brings is a row at once, kept
 * apart from the reads so a trade that lands before a read answers still shows. Each fence asks for a
 * read of that pool that reaches the fence (pinned to its checkpoint, so a cached answer cannot leave a
 * gap), and a live pool needs no timer; a pool that is not live polls on its own while the other streams.
 * A list over more pools than one stream carries stays on its polls.
 */
function useLiveTrades(client: QueryClient, poolKeys: readonly VenuePoolKey[], enabled: boolean) {
  const [live, setLive] = useState<Readonly<{ pools: string; live: ReadonlySet<string> }>>({ pools: "", live: new Set() });
  const [streamed, setStreamed] = useState({ pools: "", byPool: NO_STREAMED_TRADES });
  const pools = poolKeys.join(",");
  useEffect(() => {
    const hub = enabled && poolKeys.length <= MARKET_STREAM_BUDGET.maxPoolsPerClient ? tabMarketStream() : null;
    if (!hub) return;
    return followPoolTrades({
      hub,
      client,
      poolKeys,
      read: readRecentPoolTrades,
      onRow: (row, poolKey) => setStreamed((held) => {
        const byPool = new Map(held.pools === pools ? held.byPool : NO_STREAMED_TRADES);
        byPool.set(poolKey, withLiveRows(byPool.get(poolKey) ?? NO_TRADES, [row]));
        return { pools, byPool };
      }),
      onState: (poolKey, state) => setLive((held) => {
        const next = new Set(held.pools === pools ? held.live : []);
        if (state === "live") next.add(poolKey);
        else next.delete(poolKey);
        return { pools, live: next };
      }),
      schedule: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      now: Date.now,
      random: Math.random,
    });
    // `poolKeys` is keyed by `pools`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, pools, enabled]);
  return {
    live: enabled && live.pools === pools ? live.live : new Set<string>(),
    streamed: streamed.pools === pools ? streamed.byPool : NO_STREAMED_TRADES,
  };
}

function reachesHistory(read: PoolTradesRead | undefined, through: number): boolean {
  return read !== undefined && !read.stale && (read.checkpoint ?? -1) >= through;
}

function backfillPoolTrades(client: QueryClient, poolKeys: readonly VenuePoolKey[], through: number, cancelled?: AbortSignal) {
  for (const poolKey of poolKeys) {
    const queryKey = poolTradesKey(poolKey);
    const reached = () => reachesHistory(client.getQueryData<PoolTradesRead>(queryKey), through);
    if (reached()) continue;
    const fetchStatus = client.getQueryState(queryKey)?.fetchStatus;
    const alreadyFetching = fetchStatus === "fetching" || fetchStatus === "paused";
    const fetch = () => client.fetchQuery({
      queryKey,
      queryFn: async ({ signal }) => {
        const read = await readRecentPoolTrades(poolKey, signal, through);
        if (!reachesHistory(read, through)) throw new PublicError(UNAVAILABLE, { code: "service_unavailable" });
        const newest = newestRead(client, poolKey, read);
        return reachesHistory(newest, through) ? newest : read;
      },
      staleTime: 0,
      retry: (count, error) => count === 0 && shouldRetry(count, error),
      retryDelay,
    }).catch(() => undefined);
    void fetch().then(() => {
      // A joined poll may predate this coverage window. Only a read at its boundary can close the gap.
      if (alreadyFetching && !cancelled?.aborted && !reached()) return fetch();
    });
  }
}

function useSharedHistoryBackfill(client: QueryClient, poolKeys: readonly VenuePoolKey[], through: number | null) {
  const pools = poolKeys.join(",");
  const backfill = useEffectEvent((at: number, cancelled: AbortSignal) => backfillPoolTrades(client, poolKeys, at, cancelled));
  useEffect(() => {
    if (through === null) return;
    const pending = new AbortController();
    backfill(through, pending.signal);
    return () => pending.abort();
  }, [client, pools, through]);
}

function outsideSharedTape(rows: readonly ActivityRow[], data: SharedCoinTape["data"], live: boolean) {
  if (!data) return rows;
  return rows.filter((row) => (!live || row.checkpoint < data.coverage[0].fromCheckpoint) &&
    !data.coverage.some((span) => coveredCheckpoint(span, row.checkpoint)));
}

function useHistoricalPoolTrades({ client, poolKeys, chartPoolKey, sharedLive, through, live }: Readonly<{
  client: QueryClient;
  poolKeys: readonly VenuePoolKey[];
  chartPoolKey: VenuePoolKey;
  sharedLive: boolean;
  through: number | null;
  live: ReadonlySet<string>;
}>) {
  const polling = indexedPoolPolling(LIVE_POLL_MS);
  const chartPoolIndex = poolKeys.indexOf(chartPoolKey);
  return useQueries({
    queries: poolKeys.map((poolKey) => ({
      queryKey: poolTradesKey(poolKey),
      queryFn: async ({ signal }: { signal: AbortSignal }) => newestRead(client, poolKey, await readRecentPoolTrades(poolKey, signal, null)),
      ...polling,
      enabled: !sharedLive || poolKey === chartPoolKey,
      refetchInterval: sharedLive && poolKey !== chartPoolKey
        ? false
        : poolRefetchInterval(live, poolKey, polling.refetchInterval),
    })),
    // Keep the usable rows while each pool catches up independently.
    combine: (results) => {
      const unresolved = through === null ? results : results.filter((result) => !reachesHistory(result.data, through));
      const failed = unresolved.find((result) => result.isError || result.data?.stale);
      const reads = results.flatMap((result) => result.data ? [result.data] : []);
      return {
        chartRows: results[chartPoolIndex]?.data?.rows ?? NO_TRADES,
        isPending: unresolved.some((result) => result.isPending || (through !== null && result.fetchStatus !== "idle")),
        unavailable: failed !== undefined,
        error: failed?.error,
        rows: reads.flatMap((read) => read.rows).sort((a, b) => compareEventCursors(b.position, a.position)).slice(0, POOL_TRADES_LOOKBACK),
        refetch: () => Promise.all(results.map((result) => result.refetch())),
      };
    },
  }, client);
}

function missingHistoryThrough(tape: SharedCoinTape): number | null {
  if (!tape.live || !tape.data) return null;
  const from = tape.data.coverage[0].fromCheckpoint;
  if (from === 0) return null;
  const oldest = tape.data.swaps[POOL_TRADES_LOOKBACK - 1];
  return !oldest || cursorCheckpoint(oldest.cursor)! < from ? from - 1 : null;
}

export function useIndexedPoolTradeView(poolKeys: readonly VenuePoolKey[], chartPoolKey: VenuePoolKey, tape: SharedCoinTape) {
  const { live: sharedLive, data } = tape;
  const swaps = data?.swaps;
  const client = useAppQueryClient();
  const liveScreen = useLiveScreen();
  // Chart markers retain a primary-pool window when the coin-wide tape fills with other venues.
  const chartPools = useMemo(() => [chartPoolKey], [chartPoolKey]);
  const otherPools = poolKeys.filter((poolKey) => poolKey !== chartPoolKey);
  const withinBudget = poolKeys.length <= MARKET_STREAM_BUDGET.maxPoolsPerClient;
  const chart = useLiveTrades(client, chartPools, liveScreen && (withinBudget || sharedLive));
  const other = useLiveTrades(client, otherPools, liveScreen && withinBudget && !sharedLive);
  const through = missingHistoryThrough(tape);
  useSharedHistoryBackfill(client, poolKeys, through);
  const query = useHistoricalPoolTrades({
    client, poolKeys, chartPoolKey, sharedLive, through, live: new Set([...chart.live, ...other.live]),
  });
  const shared = useMemo((): TradeView | null => swaps ? {
    rows: swaps.map(coinSwapRow),
    quotes: new Map(swaps.map((swap) => [swap.cursor, coinSwapUnits(swap)])),
  } : null, [swaps]);
  const sharedChartRows = data?.chartRows ?? NO_TRADES;
  const chartRows = useMemo(() => {
    const poolRows = withLiveRows(query.chartRows, chart.streamed.get(chartPoolKey) ?? NO_TRADES);
    return withLiveRows(poolRows, sharedChartRows);
  }, [query.chartRows, chart.streamed, chartPoolKey, sharedChartRows]);
  const fallback = withLiveRows(query.rows, [...chart.streamed.values(), ...other.streamed.values()].flat());
  const pinned = outsideSharedTape(fallback, data, sharedLive);
  const recent = shared ? { rows: withLiveRows(shared.rows, pinned), quotes: shared.quotes } : { rows: pinned };
  const needsHistory = !sharedLive || through !== null;
  return {
    recent,
    chartRows,
    historyHead: pinned[0] ?? null,
    unavailable: needsHistory && query.unavailable,
    pending: needsHistory && query.isPending,
    error: query.error,
    retry: () => through === null ? void query.refetch() : backfillPoolTrades(client, poolKeys, through),
  };
}

export function IndexedPoolTrades({ trades, units }: Readonly<{
  trades: ReturnType<typeof useIndexedPoolTradeView>;
  units: ActivityUnits;
}>) {
  const { explorer } = useDevicePrefs();
  usePublishWalletTrades(trades.chartRows);
  const [held, setHeld] = useState<TradeView | null>(null);
  const view = held ?? trades.recent;
  const { rows, quotes } = view;
  if (!rows.length && trades.unavailable) {
    return <EmptyState title={UNAVAILABLE} role="alert" action={<Button size="sm" onClick={trades.retry}>Try again</Button>}>
      <DiagnosticCode message={publicErrorMessage(trades.error, UNAVAILABLE)} generic={UNAVAILABLE} />
    </EmptyState>;
  }
  if (!rows.length && trades.pending) return <TradeListSkeleton />;
  return rows.length
    ? <TradeList rows={rows.slice(0, RECENT_TRADES_LIMIT)} availableRows={rows}
      units={units} explorer={explorer} next={null} quotes={quotes} hold={(keep) => setHeld(keep ? view : null)} />
    : <EmptyState title="No swaps indexed yet">New swaps will appear here.</EmptyState>;
}
