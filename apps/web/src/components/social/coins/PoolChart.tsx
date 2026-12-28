"use client";

import { useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { suiPoolQuote, type PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { indexedPoolPolling, readIndexedPool } from "./indexed-pool-query.ts";
import { atCheckpoint, browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { useChartPrice, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartStream, type LastPrices } from "#web/components/launchpad/chart/chart-stream.ts";
import { canWidenPool, chartReadAtLeast, chartTailRequest, readChartPool, readNewestTrade, type ChartPoolRead, type ChartSnapshot } from "#web/components/launchpad/chart/chart-client.ts";
import { afterChartSourceRead, chartKey, chartRequest, initialChart, retainChartHistory, type ChartCandlePage, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { useChartOverview } from "#web/components/launchpad/chart/use-chart-overview.ts";
import { useCoinChartControls, useEntryRange } from "#web/components/launchpad/chart/chart-preferences.ts";
import { useIntervalReach } from "#web/components/launchpad/chart/interval-prefetch.ts";
import { contextImproves } from "#web/components/launchpad/chart/chart-context.ts";
import { ContextRetry, openingHistory, sectionTrades, snapshotTrades } from "#web/components/launchpad/chart/chart-context-read.ts";
import { ChartTouchInspection, useChartInspection } from "#web/components/charts/kline/chart-inspection.ts";
import styles from "#web/components/launchpad/chart/Chart.module.css";
import { ChartView, PRICE_HISTORY_UNAVAILABLE } from "#web/components/launchpad/chart/ChartView.tsx";
import { useChartUnits } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { AllTimeHigh, readCandlePage, usePoolAllTimeHigh } from "#web/components/launchpad/chart/use-all-time-high.ts";
import { useLiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { shouldRetry } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { ChartCoin } from "#web/components/charts/kline/chart-coin.ts";

const REFRESH_MS = 15_000;

async function readPoolChart(poolKey: string, controls: ChartControls, signal: AbortSignal, checkpoint: number | null) {
  // Align the read clock so viewers with the same controls share relay URLs.
  const readAt = Math.floor(Date.now() / REFRESH_MS) * REFRESH_MS;
  const read = await readIndexedPool(PRICE_HISTORY_UNAVAILABLE, signal, (market) => readChartPool(poolKey, controls, atCheckpoint(market, checkpoint), readAt));
  if (read.section.state === "unavailable") throw new PublicError(PRICE_HISTORY_UNAVAILABLE, { code: "service_unavailable" });
  return { ...read, readAt };
}

/** Candles to draw before a stream reads its own. */
type Handoff = Readonly<{ key: string; read: ChartPoolRead }>;

/**
 * The candles just read for `controls`, when they are as new as `shown`, the newest checkpoint drawn. Others could hide a
 * trade already seen, so the chart keeps the size it shows until a new read lands. Live has its own tape.
 */
function savedCandles(client: QueryClient, poolKey: string, controls: ChartControls, shown: number): Handoff | undefined {
  if (controls.range === "live") return undefined;
  const key = chartKey(controls);
  const saved = client.getQueryState<ChartPoolRead>(["pool-candles", poolKey, key]);
  if (saved?.data?.section.state !== "available" || Date.now() - saved.dataUpdatedAt >= REFRESH_MS) return undefined;
  return (saved.data.section.provenance.checkpoint ?? -1) < shown ? undefined : { key, read: saved.data };
}

/**
 * `read`, or when it misses a trade the chart already showed at `shown`, one more `readAgain` at that trade if it answers.
 * Otherwise `read` is still drawn, since a new size has no other candles, and `onRefused` hears why the second read failed.
 */
async function reachingShown(read: ChartPoolRead, shown: number, readAgain: () => Promise<ChartPoolRead>, onRefused: (error: unknown) => void): Promise<ChartPoolRead> {
  const reaches = ({ page, section }: ChartPoolRead) => page !== null && (section.provenance?.checkpoint ?? -1) >= shown;
  if (reaches(read)) return read;
  const again = await readAgain().catch((error: unknown) => { onRefused(error); return read; });
  return reaches(again) ? again : read;
}

const unframed = (chart: ReactNode) => chart;

/**
 * One venue pool's candles: HTTP history from the pool-keyed market read, then the tab's market stream.
 * `live` is a pool the tab's market stream serves; its stream status is shown.
 */
export function PoolChart({ poolKey, coinType, symbol, decimals, quote = suiPoolQuote(), initialControls, live = false, price, uncovered, frame = unframed }: Readonly<{
  poolKey: string; coinType?: string; symbol: string; decimals: number;
  quote?: PoolQuote;
  initialControls: ChartControls;
  live?: boolean;
  /** The current price the page shows beside the chart, held to the page's own rule; the chart's own price when absent. */
  price?: ChartPriceUpdate | null;
  /** Shown instead while the market read does not know this pool. */
  uncovered?: ReactNode;
  /** Wrap the chart and its fallback in the page's card. */
  frame?: (chart: ReactNode) => ReactNode;
}>) {
  const { controls, ready, commit, chosen } = useCoinChartControls(true, initialControls, false);
  // A saved range this pool barely traded in opens on all history instead, once (`useEntryRange`).
  const entryRange = useEntryRange();
  const { quoteUsd, tradeUsd, marketCap, holding, unitChoice } = useChartUnits({ compact: true });
  const liveScreen = useLiveScreen();
  const pageCoin = useContext(ChartCoin);
  const coinPage = pageCoin !== null;
  const key = chartKey(controls);
  const stream = useRef<ChartStream | null>(null);
  const recoveryCheckpoint = useRef<number | null>(null);
  const [state, setState] = useState(() => initialChart(key, true));
  const own = useChartPrice(poolKey);
  const latest = price === undefined ? own : price;
  const client = useAppQueryClient();
  const queryKey = ["pool-candles", poolKey, key] as const;
  const polling = indexedPoolPolling(REFRESH_MS);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => readPoolChart(poolKey, controls, signal, recoveryCheckpoint.current),
    ...polling,
    enabled: false,
  }, client);
  const handoff = useRef<Handoff | undefined>(undefined);
  const [lastPrices] = useState((): LastPrices => new Map());
  // `value` is what the drawn candles reach; `seen` is the newest any size has reached, so older candles never lower it.
  const checkpoint = useRef<{ key: string; poolKey: string; value: number; seen: number } | undefined>(undefined);
  // A sale's live pool chart draws the coin's ATH line, as a bonding coin's chart does. On a listed coin's page the same
  // read only gives the first price, which the move since then compares with.
  const allTimeHigh = usePoolAllTimeHigh(live && coinType ? coinType : pageCoin, poolKey, quote.coinType, query.data !== undefined, {
    chart: (choice, signal) => readPoolChart(poolKey, choice, signal, null),
    candles: (request, signal) => readIndexedPool(PRICE_HISTORY_UNAVAILABLE, signal, (market) => readCandlePage(poolKey, request, market)),
  });
  const { inspectedRef, gestures, inspectTouch } = useChartInspection();
  const { host, overview, fit, clear } = useChartOverview(inspectedRef);
  const displayed = overview ?? controls;
  const checked = useRef(false);
  const [contextRetry] = useState(() => new ContextRetry());
  const pendingRange = useRef<ChartControls | null>(null);
  const candidateQuery = (choice: ChartControls) => ({
    queryKey: ["pool-candles", poolKey, chartKey(choice)],
    queryFn: ({ signal }: { signal: AbortSignal }) => readPoolChart(poolKey, choice, signal, null),
    staleTime: REFRESH_MS, retry: false,
  });
  // A candle size starts loading when the trader reaches for it; the press below draws that read, or joins it on its way.
  const reach = useIntervalReach(displayed, (next) => {
    // The press may join this read, so it retries as the chart's own does.
    // One that was refused is not asked for again until the trader does.
    for (const choice of next) {
      const query = candidateQuery(choice);
      if (client.getQueryState(query.queryKey)?.status !== "error") void client.prefetchQuery({ ...query, retry: shouldRetry, retryDelay: polling.retryDelay });
    }
  });
  const change = (choice: ChartControls) => {
    clear();
    entryRange.picked();
    contextRetry.cancel();
    inspectedRef.current = true;
    pendingRange.current = null;
    stream.current?.stop();
    stream.current = null;
    const next = commit(choice, true, displayed);
    const nextKey = chartKey(next);
    // The stream just stopped left the price it showed. Without one the newest trade has no price, and saved candles would name an older one.
    const held = lastPrices.has(poolKey) ? savedCandles(client, poolKey, next, checkpoint.current?.seen ?? -1) : undefined;
    handoff.current = held;
    if (held) setState(afterChartSourceRead(initialChart(nextKey, true), nextKey, "venue", held.read.section, null));
  };
  const readCandidate = (choice: ChartControls): Promise<ChartSnapshot> => {
    return client.fetchQuery(candidateQuery(choice))
      .then(read => ({ key: chartKey(choice), readAt: read.readAt, pools: [[poolKey, read]] }));
  };
  const fitOpening = (section: Section<ChartCandlePage>) => {
    const history = openingHistory([section]);
    if (!history?.times.length) return;
    checked.current = history.fresh;
    fit(history.times, controls);
  };
  const fitContext = useEffectEvent(async (section: Section<ChartCandlePage>, currentSection: () => Section<ChartCandlePage> | null) => {
    if (inspectedRef.current) return;
    const now = Date.now();
    if (contextRetry.blocks(checked.current, now, [section])) return;
    if (!chosen && controls.range === "all") return fitOpening(section);
    if (section.state !== "available") return;
    const wide = pendingRange.current ?? entryRange.step(controls, [section]);
    pendingRange.current = wide;
    checked.current = true;
    const next = wide;
    if (!next || chartKey(next) === key) return;
    const eligible = () => !inspectedRef.current && currentSection() !== null;
    const snapshot = await readCandidate(next).catch(() => null);
    if (!eligible()) return;
    pendingRange.current = null;
    if (!snapshot) return;
    const fitted = next;
    const read = snapshot.pools[0]![1];
    const current = currentSection();
    if (!current) return;
    if (!canWidenPool(read.section, current)) {
      if (contextRetry.defer(snapshot.pools, new Map([[poolKey, current]]), Date.now())) pendingRange.current = wide;
      return;
    }
    if (!contextImproves(snapshotTrades(snapshot), fitted, sectionTrades([current]), controls, Date.now())) return;
    stream.current?.stop();
    stream.current = null;
    setState(afterChartSourceRead(initialChart(snapshot.key, true), snapshot.key, "venue", read.section, null));
    handoff.current = { key: snapshot.key, read };
    if (!chosen && fitted.range === "all") fit(snapshotTrades(snapshot), fitted);
    commit(fitted, false);
  });
  const load = useEffectEvent(async (checkpoint: number | null, supersedes: boolean) => {
    recoveryCheckpoint.current = checkpoint;
    // `refetch` joins a read still in flight, and one lost in a dead network never settles.
    if (supersedes) await client.cancelQueries({ queryKey, exact: true });
    const result = await query.refetch({ cancelRefetch: false });
    if (result.error) throw result.error;
    if (!result.data) throw new PublicError(PRICE_HISTORY_UNAVAILABLE, { code: "service_unavailable" });
    return result.data;
  });
  const pollMs = useEffectEvent(() => {
    const state = client.getQueryState(queryKey);
    if (!state) return REFRESH_MS;
    const delay = polling.refetchInterval({ state });
    if (delay === false) return false;
    if (document.hidden) return delay;
    return Math.max(0, Math.max(state.dataUpdatedAt, state.errorUpdatedAt) + delay - Date.now());
  });
  const unknown = uncovered !== undefined && query.error instanceof PublicError && query.error.httpStatus === 404;
  useEffect(() => {
    if (!ready || unknown) return;
    // A chart that streams nothing stays silent.
    const seed = handoff.current?.key === key ? handoff.current.read : undefined;
    handoff.current = undefined;
    const previous = checkpoint.current;
    let plotted = previous?.key === key && previous.poolKey === poolKey ? previous.value : undefined;
    // A new size's first read can be a cached one, or an early one from before the newest trade on screen.
    const shown = previous?.poolKey === poolKey && previous.key !== key ? previous.seen : -1;
    // After a refused second read, this stream's own reads start only once the server's "wait" is over. What it shows stays.
    let refusal: Promise<void> | undefined;
    let refusalTimer: ReturnType<typeof setTimeout> | undefined;
    let lastSection: Section<ChartCandlePage>;
    const inspect = () => { if (lastSection) void fitContext(lastSection, () => stream.current === client ? lastSection : null); };
    const client = new ChartStream({
      pools: [poolKey], ...(coinType ? { coin: coinType } : {}), expected: null, migration: () => null,
      request: () => chartTailRequest(controls, Date.now()),
      load: async (_, at, supersedes) => {
        await refusal;
        return chartReadAtLeast(await reachingShown(await load(at, supersedes), shown, () => load(shown, true), (error) => {
          const seconds = error instanceof PublicError ? error.retryAfterSeconds : undefined;
          if (seconds) refusal = new Promise(resolve => { refusalTimer = setTimeout(resolve, seconds * 1_000); });
        }), plotted);
      },
      ...(controls.range !== "live" && { newestTrade: (pool, at) => readNewestTrade(pool, atCheckpoint(browserMarketDependencies(null), at)) }),
      pollMs: () => pollMs(), livePolls: !liveScreen, retryReadErrors: false, lastPrices,
      onSection: (_, section) => {
        if (stream.current !== client) return;
        if (section.state !== "unavailable" && section.provenance.checkpoint !== null) {
          plotted = section.provenance.checkpoint;
          checkpoint.current = { key, poolKey, value: plotted, seen: Math.max(plotted, checkpoint.current?.poolKey === poolKey ? checkpoint.current.seen : -1) };
        }
        lastSection = retainChartHistory(lastSection, section);
        inspect();
        setState((previous) => afterChartSourceRead(previous.key === key ? previous : initialChart(key, true), key, "venue", section, null));
      },
    });
    stream.current = client;
    if (pendingRange.current) checked.current = false;
    client.start(seed ? [[poolKey, seed]] : undefined);
    return () => {
      if (stream.current === client) stream.current = null;
      clearTimeout(refusalTimer);
      client.stop();
    };
  }, [poolKey, coinType, controls, key, ready, live, unknown, liveScreen, contextRetry, lastPrices]);

  if (unknown) return frame(uncovered);
  const view = <div ref={host} className={styles.chartHost} {...gestures} {...reach}><ChartView
    compact
    keepContext={coinPage}
    source={{ curvePoolKey: null, venuePoolKey: poolKey, migration: null, expected: null, symbol, memeDecimals: decimals, quoteDecimals: quote.decimals, quoteType: quote.coinType, quoteSymbol: quote.symbol }}
    // While the dollar rate is still being read, the chart holds its loading frame rather than plot in the quote coin first.
    state={state.key === key && !holding ? state : initialChart(key, true)}
    currentPrice={latest?.price ?? null}
    controls={displayed}
    request={chartRequest(controls, query.data?.readAt ?? 0)}
    quoteUsd={quoteUsd}
    tradeUsd={tradeUsd}
    marketCap={marketCap}
    unitChoice={unitChoice}
    hidden={[]}
    pending={query.isFetching}
    diagnostic={query.error ? publicErrorMessage(query.error, PRICE_HISTORY_UNAVAILABLE) : undefined}
    onControls={change}
    onToggle={() => {}}
    onRefresh={() => void stream.current?.refresh()}
  /></div>;
  // A legacy coin's screen names the coin around its chart; a sale's live pool chart names it here.
  const content = live && coinType ? <ChartCoin.Provider value={coinType}><AllTimeHigh value={allTimeHigh}>{view}</AllTimeHigh></ChartCoin.Provider> : view;
  return frame(<ChartTouchInspection value={inspectTouch}>{content}</ChartTouchInspection>);
}
