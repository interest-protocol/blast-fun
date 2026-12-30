"use client";

import { SwapIcon } from "#web/components/blast-ui/Icons.tsx";
import { useContext, useEffect, useMemo, useState } from "react";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { useInfiniteQuery, useQueries, type QueryClient } from "@tanstack/react-query";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { readPoolTrades } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { TradeListRequested } from "#web/components/launchpad/activity/trade-list-requested.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { TradeList, TradeListSkeleton, type ActivityUnits, type TradeQuoteUnits } from "#web/components/launchpad/activity/ActivityView.tsx";
import { usePublishWalletTrades } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { venueTradeRow, type VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { atCheckpoint } from "#web/components/launchpad/blast-infra-browser.ts";
import { LIVE_POLL_MS } from "#web/components/launchpad/use-market-poll.ts";
import type { CoinTradeCue } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { cursorCheckpoint, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useLiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { retryDelay, shouldRetry } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { indexedPoolPolling, readIndexedPool } from "./indexed-pool-query.ts";
import { commonPoolCursor, throughPoolCursor, followPoolTrades, newestRead, poolRefetchInterval, poolTradesKey, poolWindowChange, POOL_TRADES_LOOKBACK, withConfirmedPoolFees, withLiveRows, type PoolTradesRead } from "./indexed-pool-live.ts";

import { coinSwapRow, coinSwapUnits, coveredCheckpoint, type SharedCoinTape } from "./use-shared-coin-tape.ts";

const UNAVAILABLE = "Trades couldn’t load";
const NO_TRADES: readonly ActivityRow[] = [];
const NO_STREAMED_TRADES: ReadonlyMap<VenuePoolKey, readonly ActivityRow[]> = new Map();

type TradeView = Readonly<{ rows: readonly ActivityRow[]; quotes?: ReadonlyMap<string, TradeQuoteUnits> }>;

/** One pool's newest swaps; `at`: a checkpoint the read must reach (the pool's stream fence), or null for a poll. */
async function readRecentPoolTrades(poolKey: VenuePoolKey, signal: AbortSignal, at: number | null, before?: string, limit = POOL_TRADES_LOOKBACK) {
  const read = await readIndexedPool(UNAVAILABLE, signal, (market) => readPoolTrades(poolKey, { limit, before }, atCheckpoint(market, at)));
  if (read.status === "unavailable" || read.data.kind === "refused") throw new PublicError(UNAVAILABLE, { code: "service_unavailable" });
  if (before && read.data.value.trades.some(trade => compareEventCursors(trade.cursor, before) >= 0))
    throw new PublicError(UNAVAILABLE, { code: "service_unavailable" });
  return {
    next: read.data.value.trades.length === limit ? read.data.value.trades.at(-1)!.cursor : null,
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
  const [fences, setFences] = useState<ReadonlyMap<string, number>>(new Map());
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
      onFence: (key, at) => setFences(held => new Map(held).set(key, at)),
      onState: (poolKey, state) => {
        if (state !== "live") setFences(held => {
          const next = new Map(held);
          next.delete(poolKey);
          return next;
        });
        setLive((held) => {
          const next = new Set(held.pools === pools ? held.live : []);
          if (state === "live") next.add(poolKey);
          else next.delete(poolKey);
          return { pools, live: next };
        });
      },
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
    fences,
    streamed: streamed.pools === pools ? streamed.byPool : NO_STREAMED_TRADES,
  };
}

/** A coverage boundary is immutable. Keep its page separate from the chart's advancing head. */
function useSharedHistoryBackfill(client: QueryClient, poolKeys: readonly VenuePoolKey[], through: number | null, enabled: boolean) {
  return useQueries({
    queries: through === null ? [] : poolKeys.map((poolKey) => {
      const before = `${through + 1}:0:0:0`;
      return {
        queryKey: ["indexed-pool-trade-history", poolKey, before],
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const read = await readRecentPoolTrades(poolKey, signal, through, before);
          if (read.stale || (read.checkpoint ?? -1) < through)
            throw new PublicError(UNAVAILABLE, { code: "service_unavailable" });
          return read;
        },
        initialData: () => {
          const head = client.getQueryData<PoolTradesRead>(poolTradesKey(poolKey));
          return head && !head.stale && head.checkpoint === through ? head : undefined;
        },
        enabled,
        staleTime: Infinity,
        retry: (count: number, error: Error) => count === 0 && shouldRetry(count, error),
        retryDelay,
      };
    }),
    combine: (results) => ({
      boundary: commonPoolCursor(results.map(result => result.data)),
      rows: results.flatMap(result => result.data?.rows ?? []),
      pending: results.some(result => result.isPending),
      unavailable: results.some(result => result.isError),
      error: results.find(result => result.isError)?.error,
      retry: () => Promise.all(results.filter(result => result.isError).map(result => result.refetch())),
    }),
  }, client);
}

function outsideSharedTape(rows: readonly ActivityRow[], data: SharedCoinTape["data"], live: boolean) {
  if (!data) return rows;
  return rows.filter((row) => (!live || row.checkpoint < data.coverage[0].fromCheckpoint) &&
    !data.coverage.some((span) => coveredCheckpoint(span, row.checkpoint)));
}

function useHistoricalPoolTrades({ client, poolKeys, chartPoolKey, sharedLive, live, fences }: Readonly<{
  client: QueryClient;
  poolKeys: readonly VenuePoolKey[];
  chartPoolKey: VenuePoolKey;
  sharedLive: boolean;
  live: ReadonlySet<string>;
  fences: ReadonlyMap<string, number>;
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
      const failed = results.find((result) => result.isError || result.data?.stale);
      const reads = results.flatMap((result) => result.data ? [result.data] : []);
      return {
        boundary: commonPoolCursor(reads),
        through: Math.min(...reads.map(read => read.checkpoint ?? -1)),
        caughtUp: poolKeys.every((key, index) => live.has(key) &&
          (results[index]?.data?.checkpoint ?? -1) >= (fences.get(key) ?? Infinity)),
        chartRows: results[chartPoolIndex]?.data?.rows ?? NO_TRADES,
        isPending: results.some((result) => result.isPending),
        unavailable: failed !== undefined,
        error: failed?.error,
        rows: reads.flatMap((read) => read.rows).sort((a, b) => compareEventCursors(b.position, a.position)).slice(0, POOL_TRADES_LOOKBACK),
        refetch: () => Promise.all(results.map((result) => result.refetch())),
      };
    },
  }, client);
}

function missingHistoryThrough(tape: SharedCoinTape): number | null {
  if (!tape.data) return null;
  const from = tape.data.coverage[0].fromCheckpoint;
  if (from === 0) return null;
  const oldest = tape.data.swaps[POOL_TRADES_LOOKBACK - 1];
  return !oldest || cursorCheckpoint(oldest.cursor)! < from ? from - 1 : null;
}

/** A shorter shared snapshot may need a pinned page from every pool.
 * A poll from before the gap cannot prove that the older trades are consecutive. */
function pressureHistory(
  tape: SharedCoinTape, rankable: readonly ActivityRow[], through: number | null,
  query: ReturnType<typeof useHistoricalPoolTrades>, history: ReturnType<typeof useSharedHistoryBackfill>,
) {
  if (!tape.live && !query.isPending && !query.unavailable) {
    // All pools must have caught up to the newest polled trade. Once each
    // pool has read through its reconnect checkpoint its next fills can advance beyond the last poll.
    const head = query.caughtUp ? query.rows[0] : rankable[0];
    const required = Math.max(through ?? -1, head?.checkpoint ?? -1);
    if (!tape.data || query.through >= required) return rankable;
  }
  if (!tape.data || through === null || history.pending || history.unavailable) return null;
  // Until then use just the confirmed coin snapshot and its pinned history.
  const prior = outsideSharedTape(history.rows, tape.data, true);
  return throughPoolCursor(withLiveRows(tape.data.swaps.map(coinSwapRow), prior), history.boundary);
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
  const history = useSharedHistoryBackfill(client, poolKeys, through, sharedLive);
  const query = useHistoricalPoolTrades({
    client, poolKeys, chartPoolKey, sharedLive, live: new Set([...chart.live, ...other.live]), fences: new Map([...chart.fences, ...other.fences]),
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
  const streamed = [...chart.streamed.values(), ...other.streamed.values()].flat();
  const fallback = withLiveRows(withConfirmedPoolFees(query.rows, streamed), streamed);
  const pinned = withLiveRows(outsideSharedTape(fallback, data, sharedLive), outsideSharedTape(history.rows, data, sharedLive));
  const recent = shared ? { rows: withLiveRows(withConfirmedPoolFees(shared.rows, fallback), pinned), quotes: shared.quotes } : { rows: pinned };
  const unavailable = sharedLive ? history.unavailable : query.unavailable;
  const boundary = sharedLive ? history.boundary : query.boundary;
  const rankable = throughPoolCursor(recent.rows, boundary);
  return {
    recent,
    poolKeys,
    rankable,
    pressureRows: pressureHistory(tape, rankable, through, query, history),
    full: recent.rows.length >= POOL_TRADES_LOOKBACK || !!boundary,
    chartRows,
    historyHead: pinned[0] ?? null,
    unavailable,
    pending: sharedLive ? history.pending : query.isPending,
    error: sharedLive ? history.error : query.error,
    retry: sharedLive ? history.retry : query.refetch,
  };
}

// A busy pool can end its page before another does. Advance only through the
// range all pools answered, including alternate swaps removed from the display.
async function olderPoolPage(pools: readonly VenuePoolKey[], before: string | undefined, signal: AbortSignal) {
  const reads = await Promise.all(pools.map(pool => readRecentPoolTrades(pool, signal, null, before, 50)));
  if (reads.some(read => read.stale)) throw new PublicError(UNAVAILABLE, { code: "service_unavailable" });
  const next = commonPoolCursor(reads);
  const rows = throughPoolCursor(reads.flatMap(read => read.rows), next);
  return { rows, next, scanned: Math.max(...reads.map(read => read.next ? 50 : read.rows.length)) };
}

function mergeViews(head: TradeView, older: readonly ActivityRow[]): TradeView {
  const unique = new Map(older.map(row => [row.position, row]));
  for (const row of head.rows) unique.set(row.position, row);
  return { ...head, rows: [...unique.values()].sort((a, b) => compareEventCursors(b.position, a.position)) };
}

type Window = TradeView & { before: string | undefined; generation: number };

function tradeWindow(recent: TradeView, previous: Window | null, singlePool: boolean): Window {
  if (previous) {
    const change = poolWindowChange(previous.rows.map(row => row.position), recent.rows.map(row => row.position));
    if (change === "keep") return previous;
    if (change === "advance" && previous.rows.length < 200) {
      const quotes = new Map([...previous.quotes ?? [], ...recent.quotes ?? []]);
      return { ...previous, ...mergeViews({ rows: recent.rows, quotes }, previous.rows) };
    }
  }
  // Start below a complete first page. For mixed pools or after a gap, page
  // from the newest swap so a late pool response cannot leave an unseen range.
  const complete = !previous && singlePool && recent.rows.length === POOL_TRADES_LOOKBACK;
  return { ...recent, generation: (previous?.generation ?? 0) + 1, before: complete ? recent.rows.at(-1)?.position : recent.rows[0]?.position };
}

function useTradeHistory(trades: ReturnType<typeof useIndexedPoolTradeView>) {
  const requested = useContext(TradeListRequested);
  const { recent, full, poolKeys } = trades;
  const [window, setWindow] = useState<Window | null>(null);
  const [reading, onReading] = useState(false);
  if (requested && (window || full)) {
    const next = tradeWindow(recent, window, poolKeys.length === 1);
    // Keep the loaded tail while the user is reading it. The live head still
    // feeds the new-trades control. Resume recovery when they return to the top.
    if (next !== window && (!reading || !window || next.generation === window.generation)) setWindow(next);
  }
  const before = window?.before;
  const history = useInfiniteQuery({
    queryKey: ["indexed-pool-older", poolKeys, before, window?.generation],
    gcTime: 0,
    initialPageParam: before,
    queryFn: ({ pageParam, signal }) => olderPoolPage(poolKeys, pageParam, signal),
    getNextPageParam: page => page.next,
    enabled: requested && !!window,
    retry: shouldRetry,
    retryDelay,
    staleTime: 0,
    refetchOnWindowFocus: false,
  }, useAppQueryClient());
  const pages = history.data?.pages;
  const older = useMemo(() => pages?.flatMap(page => page.rows) ?? [], [pages]);
  const scanned = pages?.reduce((sum, page) => sum + page.scanned, 0) ?? 0;
  const anchor = window?.rows[0]?.position;
  const rows = reading && anchor ? recent.rows.filter(row => compareEventCursors(row.position, anchor) > 0) : recent.rows;
  return { history, onReading, scanned, view: window ? mergeViews({ rows, quotes: new Map([...window.quotes ?? [], ...recent.quotes ?? []]) },
    [...older, ...window.rows]) : recent };
}

export function IndexedPoolTrades({ trades, units, cue }: Readonly<{
  trades: ReturnType<typeof useIndexedPoolTradeView>;
  units: ActivityUnits;
  /** The coin's newest trade: its row slides in when the trade arrived on this page. */
  cue: CoinTradeCue | null;
}>) {
  const { explorer } = useDevicePrefs();
  const entering = cue !== null && cue.receivedAt !== null ? cue.trade.cursor : null;
  usePublishWalletTrades(trades.chartRows, null, true, !trades.pending);
  const [held, setHeld] = useState<TradeView | null>(null);
  const { history, onReading, scanned, view: live } = useTradeHistory(trades);
  const view = held ?? live;
  const { rows, quotes } = view;
  const failure = trades.unavailable && <EmptyState title={rows.length ? "Trade history couldn’t load" : UNAVAILABLE} role="alert"
    action={<KitButton size="xs" onClick={trades.retry}>Try again</KitButton>}>
    <DiagnosticCode message={publicErrorMessage(trades.error, UNAVAILABLE)} generic={UNAVAILABLE} />
  </EmptyState>;
  if (!rows.length && !history.hasNextPage && !history.isError) {
    if (failure) return failure;
    return trades.pending || history.isFetching ? <TradeListSkeleton /> : <div data-empty-trades=""><EmptyState icon={<SwapIcon />} title="No recent trades" /></div>;
  }
  return <><TradeList rows={rows} entering={entering}
    history={{ onReading, scanned, pending: history.isFetching, failed: history.isError,
      load: history.hasNextPage || history.isError ? () => void (history.data ? history.fetchNextPage() : history.refetch()) : undefined }}
    units={units} explorer={explorer} next={null} quotes={quotes} hold={(keep) => setHeld(keep ? view : null)} />{failure}</>;
}
