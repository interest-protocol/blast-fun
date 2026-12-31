"use client";

import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { suiPoolQuote, type PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { useFirstVisit, useOpening } from "./FirstVisit.tsx";
import { readIndexedPool } from "./indexed-pool-query.ts";
import { candlesAge, candlesAt, currentPoolCandles, EARLY_CANDLES_MS, earlyCandlesKey, edgeCheckpoint, keepPoolCandles, leavePool, leftPool, POOL_REFRESH_MS, poolCandlesQuery, poolPolling, poolReadRefusal, pricesLeft, readOpeningCandles, readPoolCandles, refreshingRead, warmPoolCandles } from "./pool-candles.ts";
import { atCheckpoint, browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { ChartHistory } from "#web/components/launchpad/chart/chart-history.ts";
import { useChartPrice, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartStream, OPENING_REFRESH_MS, type LastPrices } from "#web/components/launchpad/chart/chart-stream.ts";
import { readOlderCandles, canWidenPool, chartReadAtLeast, chartTailRequest, readNewestTrade, type ChartPoolRead, type ChartSnapshot } from "#web/components/launchpad/chart/chart-client.ts";
import { afterChartSourceRead, chartKey, chartRequest, initialChart, PRICE_HISTORY_UNAVAILABLE, retainChartHistory, type ChartCandlePage, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { useChartOverview } from "#web/components/launchpad/chart/use-chart-overview.ts";
import { useCoinChartControls, useEntryRange } from "#web/components/launchpad/chart/chart-preferences.ts";
import { useIntervalReach } from "#web/components/launchpad/chart/interval-prefetch.ts";
import { contextImproves } from "#web/components/launchpad/chart/chart-context.ts";
import { ContextRetry, openingHistory, sectionTrades, snapshotTrades } from "#web/components/launchpad/chart/chart-context-read.ts";
import { ChartTouchInspection, useChartInspection } from "#web/components/charts/kline/chart-inspection.ts";
import styles from "#web/components/launchpad/chart/Chart.module.css";
import { ChartView } from "#web/components/launchpad/chart/ChartView.tsx";
import { useChartUnits } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { AllTimeHigh, readCandlePage, usePoolAllTimeHigh, usePoolTradeHigh } from "#web/components/launchpad/chart/use-all-time-high.ts";
import { useLiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { AutomaticChartRange, ChartCoin } from "#web/components/charts/kline/chart-coin.ts";

/** Candles to draw before a stream reads its own. */
type Handoff = Readonly<{ key: string; read: ChartPoolRead }>;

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

/** Live's history is the pool's own trades, so it needs no second read of the newest one. */
const newestTradeRead = ({ range }: ChartControls) => range === "live" ? {} : { newestTrade: (pool: string, at: number) => readNewestTrade(pool, atCheckpoint(browserMarketDependencies(null), at)) };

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
  const { controls, ready, commit, chosen, automatic, first } = useCoinChartControls(true, poolKey, initialControls, false, true, false, undefined, useOpening());
  // A saved range this pool barely traded in opens on all history instead, once (`useEntryRange`).
  const entryRange = useEntryRange();
  const { quoteUsd, tradeUsd, marketCap, holding, unitChoice } = useChartUnits({ compact: true });
  const liveScreen = useLiveScreen();
  const pageCoin = useContext(ChartCoin);
  const coinPage = pageCoin !== null;
  const key = chartKey(controls);
  const stream = useRef<ChartStream | null>(null);
  /** The pool whose first read has begun: only that one may start on edge copies. */
  const opened = useRef<string | null>(null);
  /** The trader asked to read again, whatever the server's last answer. */
  const retrying = useRef(false);
  const recoveryCheckpoint = useRef<number | null>(null);
  const [state, setState] = useState(() => initialChart(key, true));
  const own = useChartPrice(poolKey);
  const latest = price === undefined ? own : price;
  const client = useAppQueryClient();
  const { waits, leaves } = useFirstVisit(client, poolKey, first, initialControls, holding);
  const { queryKey } = poolCandlesQuery(poolKey, controls);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => {
      const opening = recoveryCheckpoint.current === null && opened.current !== poolKey && !client.getQueryData(queryKey);
      opened.current = poolKey;
      return opening ? readOpeningCandles(client, poolKey, controls, signal) : readPoolCandles(poolKey, controls, signal, recoveryCheckpoint.current);
    },
    ...poolPolling,
    enabled: false,
  }, client);
  const handoff = useRef<Handoff | undefined>(undefined);
  // A coin reopened at once starts from the price its last chart ended on, as a new candle size does.
  // Read as this chart starts, not as it is first drawn: at a wallet switch the chart it replaces is still open then.
  const lastPrices = useRef<LastPrices>(null);
  // `value` is what the drawn candles reach; `seen` is the newest any size has reached, so older candles never lower it.
  const checkpoint = useRef<{ key: string; poolKey: string; value: number; seen: number } | undefined>(undefined);
  // A sale's live pool chart draws the coin's ATH line, as a bonding coin's chart does. On a listed coin's page the same
  // read supplies the opening price and the header’s high since tracking began.
  const allTimeHigh = usePoolAllTimeHigh(live && coinType ? coinType : pageCoin, poolKey, quote.coinType, query.data !== undefined, {
    chart: (choice, signal) => readPoolCandles(poolKey, choice, signal, null),
    candles: (request, signal) => readIndexedPool(PRICE_HISTORY_UNAVAILABLE, signal, (market) => readCandlePage(poolKey, request, market)),
  });
  const high = useMemo(() => pageCoin && allTimeHigh ? { ...allTimeHigh, listed: true } : allTimeHigh, [pageCoin, allTimeHigh]);
  const recordHigh = usePoolTradeHigh(pageCoin, tradeUsd, quote.decimals, allTimeHigh !== null);
  const tradePrice = useEffectEvent((price: string, at: number) => recordHigh(price, at));
  const { inspectedRef, gestures, inspectTouch } = useChartInspection();
  const { host, overview, fit, clear } = useChartOverview(inspectedRef);
  const displayed = overview ?? controls;
  const checked = useRef(false);
  const [contextRetry] = useState(() => new ContextRetry());
  const pendingRange = useRef<ChartControls | null>(null);
  const [history] = useState(() => new ChartHistory());
  /** What this tab holds of the pool for `choice`. Live has its own tape, held for the next time it is chosen. */
  const heldCandles = (choice: ChartControls) => {
    keepPoolCandles(client, poolKey, history);
    return history.snapshot(choice, [poolKey], Date.now())?.pools[0]?.[1];
  };
  // A candle size starts loading when the trader reaches for it; the press below draws that read, or joins it on its way.
  const reach = useIntervalReach(displayed, (next) => {
    for (const choice of next) warmPoolCandles(client, poolKey, choice);
  });
  const change = (choice: ChartControls, exact = false, passing = false) => {
    clear();
    entryRange.picked();
    contextRetry.cancel();
    inspectedRef.current = true;
    pendingRange.current = null;
    // The press's read may have been the first one, not the chart's own.
    opened.current = poolKey;
    const next = commit(choice, !passing, displayed, exact);
    // The size it already waits on: its stream goes on.
    if (next === controls) return;
    stream.current?.stop();
    stream.current = null;
    show(next);
  };
  const show = (next: ChartControls) => {
    const nextKey = chartKey(next);
    const held = heldCandles(next);
    if (!held) { handoff.current = undefined; return; }
    // Only a read of this size from a moment ago that holds every trade seen stands as it is. Any other is drawn at once
    // and read again. The stream just stopped left the price it showed. Without one the newest trade has no price, and
    // candles from before it would name an older one.
    const readAt = client.getQueryState(poolCandlesQuery(poolKey, next).queryKey)?.dataUpdatedAt ?? 0;
    const current = Date.now() - readAt < POOL_REFRESH_MS && lastPrices.current?.has(poolKey) && (held.section.provenance?.checkpoint ?? -1) >= Math.max(checkpoint.current?.seen ?? -1, edgeCheckpoint(client, poolKey));
    const read = current ? held : refreshingRead(held);
    handoff.current = { key: nextKey, read };
    setState(afterChartSourceRead(initialChart(nextKey, true), nextKey, "venue", read.section, null));
  };
  const readCandidate = (choice: ChartControls): Promise<ChartSnapshot> => {
    return client.fetchQuery({ ...poolCandlesQuery(poolKey, choice), retry: false })
      .then(read => ({ key: chartKey(choice), readAt: read.readAt, pools: [[poolKey, read]] }));
  };
  const fitOpening = (section: Section<ChartCandlePage>) => {
    const history = openingHistory([section]);
    if (!history?.times.length) return;
    checked.current = history.fresh;
    fit(history.times, controls);
  };
  const decide = useEffectEvent((section: Section<ChartCandlePage>) => {
    if (!leaves(section)) return;
    stream.current?.stop();
    stream.current = null;
    show(commit(initialControls, false));
  });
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
    if (!state) return POOL_REFRESH_MS;
    const delay = poolPolling.refetchInterval({ state });
    if (delay === false) return false;
    if (document.hidden) return delay;
    return Math.max(0, Math.max(state.dataUpdatedAt, state.errorUpdatedAt) + delay - Date.now());
  });
  const early = useQuery<ChartPoolRead>({ queryKey: earlyCandlesKey(poolKey, controls), queryFn: skipToken }, client).data;
  const earlyNow = useEffectEvent(() => client.getQueryData<ChartPoolRead>(earlyCandlesKey(poolKey, controls)));
  const edgeSeen = useEffectEvent(() => ({ here: edgeCheckpoint(client, poolKey, controls), any: edgeCheckpoint(client, poolKey) }));
  const drawEarly = useRef<((read: ChartPoolRead) => void) | null>(null);
  /** What the press read stands as it is. */
  const openingSeed = useEffectEvent(() => currentPoolCandles(client, poolKey, controls));
  /** Candles from the last visit may miss trades its stream told of: they are drawn until a read, as the edge's are, unless those reach further. */
  const keepVisit = useEffectEvent(() => {
    const held = heldCandles(controls);
    if (held?.section.state === "available" && (held.section.provenance.checkpoint ?? -1) >= edgeCheckpoint(client, poolKey, controls)) client.setQueryData(earlyCandlesKey(poolKey, controls), held);
  });
  const refused = useEffectEvent(() => {
    const asked = retrying.current;
    retrying.current = false;
    return asked ? undefined : poolReadRefusal(client, poolKey, controls);
  });
  const startPrices = useEffectEvent(() => {
    const prices = lastPrices.current ?? pricesLeft(poolKey);
    lastPrices.current = prices;
    return prices;
  });
  const lastSeen = useEffectEvent(() => leftPool(poolKey)?.seen ?? -1);
  const leave = useEffectEvent((left: string, prices: LastPrices) => {
    // Its stream may have told of trades while only the candles held from before were drawn.
    const seen = checkpoint.current?.poolKey === left ? checkpoint.current.seen : prices.seen?.get(left)?.checkpoint ?? -1;
    if (seen >= 0) leavePool(left, seen, prices);
  });
  const unknown = uncovered !== undefined && query.error instanceof PublicError && query.error.httpStatus === 404;
  useEffect(() => {
    if (!ready || unknown) return;
    // A chart that streams nothing stays silent.
    const previous = checkpoint.current;
    const seed = handoff.current?.key === key ? handoff.current.read : previous?.poolKey === poolKey ? undefined : openingSeed();
    if (!seed && previous?.poolKey !== poolKey) keepVisit();
    handoff.current = undefined;
    let plotted = previous?.key === key && previous.poolKey === poolKey ? previous.value : undefined;
    // A new size's first read can be a cached one, or an early one from before the newest trade on screen.
    const shown = previous?.poolKey !== poolKey ? lastSeen() : previous.key !== key ? previous.seen : -1;
    // After a refused second read, this stream's own reads start only once the server's "wait" is over. What it shows stays.
    let refusal: Promise<void> | undefined;
    let endRefusal: (() => void) | undefined;
    // Whether the chart has read for itself, not only drawn what the tab held, and why the last one failed while it has none.
    let own = false;
    // How far its last answer reached: only one the stream took makes the chart its own.
    let answered: number | undefined;
    let failed: Section<ChartCandlePage> | undefined;
    let drawnReach = -1;
    let earlyTimer: ReturnType<typeof setTimeout> | undefined;
    let lateTimer: ReturnType<typeof setTimeout> | undefined;
    let lastSection: Section<ChartCandlePage> | undefined;
    const inspect = () => {
      if (!lastSection) return;
      decide(lastSection);
      if (stream.current !== client) return;
      void fitContext(lastSection, () => stream.current === client ? lastSection ?? null : null);
    };
    const client = new ChartStream({
      pools: [poolKey], ...(coinType ? { coin: coinType } : {}), expected: null, migration: () => null,
      request: () => chartTailRequest(controls, Date.now()),
      onTradePrice: (price, at) => tradePrice(price, at),
      load: async (_, at, supersedes) => {
        await refusal;
        if (stream.current !== client) throw new Error("The chart closed while its read waited");
        // The press's read may have been refused already: the poll asks again when its wait is over.
        const refusedAlready = own ? undefined : refused();
        if (refusedAlready) throw refusedAlready;
        const read = await load(at, supersedes);
        // The edge's candles count from the moment they are here, drawn or not: a read from before them never stands.
        const edge = edgeSeen();
        const known = Math.max(shown, own ? -1 : edge.any);
        const answer = chartReadAtLeast(await reachingShown(read, known, () => load(known, true), (error) => {
          const seconds = error instanceof PublicError ? error.retryAfterSeconds : undefined;
          if (seconds) refusal = new Promise(resolve => {
            const timer = setTimeout(resolve, seconds * 1_000);
            endRefusal = () => { clearTimeout(timer); resolve(); };
          });
        }), own || edge.here < 0 ? plotted : edge.here);
        answered = answer.section.provenance?.checkpoint ?? undefined;
        // Another size's edge candles knew of newer trades: these are drawn, but their price is an older one until a read
        // reaches those trades, however many it takes.
        return (answered ?? -1) < edge.any ? refreshingRead(answer) : answer;
      },
      ...newestTradeRead(controls),
      pollMs: () => pollMs(), livePolls: !liveScreen, retryReadErrors: false, lastPrices: startPrices(), shownFrom: () => edgeSeen().any,
      onSection: (_, section, _migration, settled = false) => {
        if (stream.current !== client) return;
        history.keep(poolKey, controls, section, Date.now(), settled);
        if (section.state === "unavailable") failed = section;
        else if (answered !== undefined && (section.provenance.checkpoint ?? -1) >= answered) own = true;
        if (section.state !== "unavailable" && section.provenance.checkpoint !== null) {
          plotted = section.provenance.checkpoint;
          checkpoint.current = { key, poolKey, value: plotted, seen: Math.max(plotted, checkpoint.current?.poolKey === poolKey ? checkpoint.current.seen : -1) };
        }
        lastSection = retainChartHistory(lastSection, section);
        inspect();
        if (stream.current !== client) return;
        setState((previous) => afterChartSourceRead(previous.key === key ? previous : initialChart(key, true), key, "venue", section, null));
      },
    });
    stream.current = client;
    // Until the chart's own read lands, and never over it. The stream does not hear of them, so they give no price.
    drawEarly.current = (read) => {
      const left = EARLY_CANDLES_MS - candlesAge(read);
      if (stream.current !== client || own || seed || previous?.poolKey === poolKey || left <= 0) return;
      const draw = (section?: Section<ChartCandlePage>) => {
        lastSection = section;
        inspect();
        if (stream.current !== client) return;
        setState(section ? afterChartSourceRead(initialChart(key, true), key, "venue", section, null) : initialChart(key, true));
      };
      const { section } = refreshingRead(read);
      const reached = section.provenance?.checkpoint ?? -1;
      if (reached <= drawnReach) return;
      drawnReach = reached;
      draw(section);
      clearTimeout(earlyTimer);
      clearTimeout(lateTimer);
      // As the stream does for an opening it cannot confirm in this time (`cancelOpening`): the wait is said in view.
      lateTimer = setTimeout(() => {
        if (stream.current === client && !own && section.state === "stale") draw({ ...section, reason: "stream-reconnecting" });
      }, OPENING_REFRESH_MS);
      earlyTimer = setTimeout(() => {
        clearTimeout(lateTimer);
        if (stream.current !== client || own) return;
        draw(failed);
      }, left);
    };
    if (pendingRange.current) checked.current = false;
    client.start(seed ? [[poolKey, seed]] : undefined);
    const waiting = earlyNow();
    if (waiting) drawEarly.current(waiting);
    return () => {
      if (stream.current === client) stream.current = null;
      endRefusal?.();
      clearTimeout(earlyTimer);
      clearTimeout(lateTimer);
      client.stop();
      leave(poolKey, client.leftPrices());
    };
  }, [poolKey, coinType, controls, key, ready, live, unknown, liveScreen, contextRetry, history]);

  useEffect(() => {
    if (early) drawEarly.current?.(early);
  }, [early]);

  if (unknown) return frame(uncovered);
  const view = <div ref={host} className={styles.chartHost} {...gestures} {...reach}><ChartView
    compact
    keepContext={coinPage}
    source={{ curvePoolKey: null, venuePoolKey: poolKey, migration: null, expected: null, symbol, memeDecimals: decimals, quoteDecimals: quote.decimals, quoteType: quote.coinType, quoteSymbol: quote.symbol }}
    // While the dollar rate is still being read, the chart holds its loading frame rather than plot in the quote coin first.
    state={state.key === key && !waits ? state : initialChart(key, true)}
    currentPrice={latest?.price ?? null}
    controls={displayed}
    // The history read holds candles from before a chosen range: those are left out of early candles too.
    request={chartRequest(controls, query.data?.readAt ?? candlesAt(early))}
    quoteUsd={quoteUsd}
    tradeUsd={tradeUsd}
    marketCap={marketCap}
    unitChoice={unitChoice}
    hidden={[]}
    pending={query.isFetching}
    livePreset
    diagnostic={query.error ? publicErrorMessage(query.error, PRICE_HISTORY_UNAVAILABLE) : undefined}
    onControls={change}
    onToggle={() => {}}
    onRefresh={() => { retrying.current = true; void stream.current?.refresh(); }}
    readOlder={(pool, request, signal) => readIndexedPool(PRICE_HISTORY_UNAVAILABLE, signal, (market) => readOlderCandles(pool, request, market))}
  /></div>;
  // A legacy coin's screen names the coin around its chart; a sale's live pool chart names it here.
  const withHigh = <AllTimeHigh value={high}>{view}</AllTimeHigh>;
  const content = live && coinType ? <ChartCoin.Provider value={coinType}>{withHigh}</ChartCoin.Provider> : withHigh;
  return frame(<AutomaticChartRange value={automatic}><ChartTouchInspection value={inspectTouch}>{content}</ChartTouchInspection></AutomaticChartRange>);
}
