"use client";

import { ChartTouchInspection, useChartInspection } from "#web/components/charts/kline/chart-inspection.ts";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useQuoteUsdState } from "#web/components/social/prices/use-quote-usd.ts";

import { atCheckpoint, browserMarketDependencies } from "../blast-infra-browser";
import { useIntervalPrefetch } from "./interval-prefetch";
import { ChartHistory } from "./chart-history.ts";
import type { KnownChartPrice } from "./chart-live-price.ts";
import { canWidenPool, chartFromSnapshot, chartPoolKeys, chartReadAtLeast, chartsVenue, chartTailRequest, readChartPool, readChartSnapshot, readOlderCandles, readNewestTrade, type ChartSnapshot, type ChartSource } from "./chart-client";
import { afterChartSourceRead, allChartInterval, chartKey, chartRequest, initialChart, retainChartHistory, sparseVenue, type ChartCandlePage, type ChartControls } from "./chart-model";
import { useChartOverview } from "./use-chart-overview.ts";
import { AllTimeHigh, useAllTimeHigh } from "./use-all-time-high.ts";
import { burstInterval } from "./chart-overview.ts";
import { contextImproves } from "./chart-context.ts";
import { ContextRetry, openingHistory, sectionTrades, snapshotTrades } from "./chart-context-read.ts";
import styles from "./Chart.module.css";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency";
import { useChartUnits } from "./chart-market-cap";
import { sameChartMigration } from "./chart-live-model";
import { ChartStream } from "./chart-stream";
import { useChartPrice } from "./chart-live-price";
import { useCoinChartControls, useEntryRange, useOutdatedChart } from "./chart-preferences";
import { ChartView, type ChartSourceName } from "./ChartView";
import { useLiveScreen } from "../coin/LiveScreen";
import { AutomaticChartRange, ChartCoin } from "#web/components/charts/kline/chart-coin.ts";

export { CompactChartLoading } from "./ChartView";

function coversRoute(candidate: ChartSnapshot, pools: readonly string[], marker: ChartSource["migration"], route: ChartSource) {
  const returnedPools = new Set(candidate.pools.map(([pool]) => pool));
  return pools.every(pool => returnedPools.has(pool)) && (!marker || sameChartMigration(marker, route.migration));
}

function plotForControls(state: ReturnType<typeof initialChart>, source: ChartSource, controls: ChartControls, committed: ChartSource["migration"], venuePoolKey: string | null, requestAt: number, compact?: boolean) {
  const key = chartKey(controls);
  const shown = state.key === key ? state : initialChart(key, chartsVenue(venuePoolKey), committed ?? state.migration);
  const plotCurve = chartPoolKeys({ ...source, venuePoolKey, migration: shown.migration }, controls, requestAt).includes(source.curvePoolKey);
  const curveContext = compact && sparseVenue(shown.venue) && shown.curve.state !== "unavailable";
  return { shown, plotCurve: plotCurve || curveContext };
}

/** The page's graduation, the same object while its facts are the same. */
function useCommittedMigration(migration: ChartSource["migration"]) {
  const cursor = migration?.cursor ?? null;
  const timestampMs = migration?.timestampMs ?? null;
  const curvePoolKey = migration?.curvePoolKey ?? null;
  const venuePoolKey = migration?.venuePoolKey ?? null;
  return useMemo(() => cursor !== null && timestampMs !== null && curvePoolKey !== null
    ? { cursor, timestampMs, curvePoolKey, venuePoolKey }
    : null, [cursor, timestampMs, curvePoolKey, venuePoolKey]);
}

/** HTTP history plus the tab's bounded same-origin market stream. */
export function CoinChart({
  source,
  compact,
  coinType,
  initialControls,
  requestedControls = initialControls,
  initialSnapshot,
  livePreset,
}: Readonly<{ source: ChartSource; compact?: boolean; coinType: string; initialControls: ChartControls; requestedControls?: ChartControls; initialSnapshot?: ChartSnapshot; livePreset: boolean }>) {
  const { quoteUsd: rate, holding } = useChartRate(source.quoteType ?? null);
  const { quoteUsd, tradeUsd, marketCap, holding: unitHolding, unitChoice } = useChartUnits({ compact, standaloneRate: rate });
  const outdated = useOutdatedChart(requestedControls, source.curvePoolKey, livePreset);
  const [entry] = useState(outdated ? undefined : initialSnapshot);
  const { controls, ready, commit, resolveAuto, applyAuto, chosen, automatic } = useCoinChartControls(compact, source.curvePoolKey, initialControls, true, livePreset, entry !== undefined, () => allChartInterval(source.launchAt, Date.now()));
  const [state, setState] = useState(() => chartFromSnapshot(source, initialControls, entry));
  const [hidden, setHidden] = useState<readonly ChartSourceName[]>([]);
  const [pending, setPending] = useState(false);
  const { network, deployment } = source.expected ?? { network: null, deployment: null };
  const expected = useMemo(() => network && deployment ? { network, deployment } : null, [network, deployment]);
  const dependencies = useMemo(() => browserMarketDependencies(expected), [expected]);
  const allTimeHigh = useAllTimeHigh(coinType, source, dependencies, compact);
  const stream = useRef<ChartStream | null>(null);
  const liveScreen = useLiveScreen();
  const known = useRef(state.migration);
  const [requestAt, setRequestAt] = useState(entry?.readAt ?? 0);
  const handoff = useRef(entry);
  const [lastPrices] = useState(() => new Map<string, KnownChartPrice>());
  const checkpoints = useRef<{ key: string; pools: Map<string, number> } | undefined>(undefined);
  const venuePoolKey = source.venuePoolKey ?? state.migration?.venuePoolKey ?? null;
  const curvePoolKey = source.curvePoolKey;
  const currentPrice = useShownPrice(venuePoolKey ?? curvePoolKey, compact);
  const committed = useCommittedMigration(source.migration);

  // A saved range this coin barely traded in opens on all history instead, once, as the server does.
  const entryRange = useEntryRange();
  const pendingRange = useRef<ChartControls | null>(null);
  const densityChecked = useRef(false);
  const [contextRetry] = useState(() => new ContextRetry());
  const { inspectedRef, gestures, inspectTouch } = useChartInspection();
  const { host, overview, fit, clear } = useChartOverview(inspectedRef);

  const displayed = overview ?? controls;
  // An interval's candles start loading when the trader reaches for it; its stream below takes that read.
  const [history] = useState(() => new ChartHistory());
  const poolsFor = (next: ChartControls, now: number) => chartPoolKeys({ curvePoolKey, venuePoolKey, migration: committed ?? known.current }, next, now);
  const { prefetch, reach } = useIntervalPrefetch({
    controls: displayed,
    pools: poolsFor,
    history,
    read: (pool, next) => readChartPool(pool, next, dependencies, Date.now(), committed ?? known.current),
  });

  const change = (choice: ChartControls, exact = false, passing = false) => {
    clear();
    entryRange.picked();
    contextRetry.cancel();
    pendingRange.current = null;
    densityChecked.current = true;
    const next = commit(choice, !passing, displayed, exact);
    // The size it already waits on: its stream goes on.
    if (next === controls) return;
    stream.current?.stop();
    stream.current = null;
    const now = Date.now();
    // Candles already read answer at once; the stream's fence then says whether trades landed since.
    const held = history.snapshot(next, poolsFor(next, now), now) ?? undefined;
    handoff.current = held;
    if (held) setRequestAt(now);
    setState((shown) => held
      ? chartFromSnapshot({ ...source, venuePoolKey, migration: committed ?? shown.migration }, next, held)
      : initialChart(chartKey(next), shown.venue !== null, shown.migration));
  };

  // It decides once every pool the chart reads has answered, on their traded buckets together.
  const adaptive = compact && !chosen;
  const fitOverview = (sections: readonly Section<ChartCandlePage>[], model: ChartControls) => {
    const history = openingHistory(sections);
    if (!history) return;
    fit(history.times, model);
    if (!history.fresh) return;
    densityChecked.current = true;
    // Still fit to this viewport, but never probe the same opening history twice.
    if (!entry?.densityChecked) return burstInterval(history.times, model.interval);
  };

  function nextContext(sections: readonly Section<ChartCandlePage>[]) {
    if (controls.range === "all" && adaptive) {
      const interval = fitOverview(sections, controls);
      return interval ? { ...controls, interval } : null;
    }
    const wide = pendingRange.current ?? entryRange.step(controls, sections);
    return wide && resolveAuto(wide);
  }

  const stepToDensity = useEffectEvent(async (reads: ReadonlyMap<string, Section<ChartCandlePage>>, pools: readonly string[], current: () => boolean) => {
    if (reads.size < pools.length || inspectedRef.current) return;
    const sections = [...reads.values()];
    const now = Date.now();
    if (contextRetry.blocks(densityChecked.current, now, sections)) return;
    const next = nextContext(sections);
    pendingRange.current = next;
    if (!next) return;
    densityChecked.current = true;
    const route = { ...source, venuePoolKey, migration: committed ?? known.current };
    const candidate = await readChartSnapshot(route, next, dependencies, now).catch(() => null);
    // A superseded stream or inspected chart keeps the current view.
    if (!current() || inspectedRef.current) return;
    pendingRange.current = null;
    if (!candidate) return;
    if (!coversRoute(candidate, pools, committed ?? known.current, route)) return;
    if (!candidate.pools.every(([pool, read]) => canWidenPool(read.section, reads.get(pool)))) {
      if (contextRetry.defer(candidate.pools, reads, Date.now())) pendingRange.current = next;
      return;
    }
    if (!contextImproves(snapshotTrades(candidate), next, sectionTrades(reads.values()), controls, Date.now())) return;
    stream.current?.stop();
    stream.current = null;
    const nextState = chartFromSnapshot(route, next, candidate);
    known.current = nextState.migration;
    setState(nextState);
    handoff.current = candidate;
    setRequestAt(candidate.readAt);
    applyAuto(next);
    if (adaptive && next.range === "all") fitOverview(candidate.pools.map(([, read]) => read.section), next);
    // Widen at most once for this visit.
    densityChecked.current = true;
  });

  useEffect(() => {
    if (!ready) return;
    const key = chartKey(controls);
    const seed = handoff.current?.key === key ? handoff.current : undefined;
    const startedAt = seed?.readAt ?? Date.now();
    const pools = chartPoolKeys({ curvePoolKey, venuePoolKey, migration: committed ?? known.current }, controls, startedAt);
    handoff.current = undefined;
    const plotted = checkpoints.current?.key === key ? checkpoints.current.pools : new Map<string, number>();
    checkpoints.current = { key, pools: plotted };
    const densityReads = new Map<string, Section<ChartCandlePage>>();
    // A short range after graduation usually reads only the venue. Until it has
    // enough candles of its own, reuse the finished curve without opening a stream.
    let requestedCurve = false;
    let retryCurve: ReturnType<typeof setTimeout> | undefined;
    const showCurveHistory = async (marker: NonNullable<ChartSource["migration"]>, venue: Section<ChartCandlePage>, retry = true) => {
      requestedCurve = true;
      const checkpoint = venue.provenance?.checkpoint ?? null;
      const read = await readChartPool(curvePoolKey, controls, atCheckpoint(dependencies, checkpoint), Date.now(), marker).catch(() => null);
      if (stream.current !== client) return;
      if (read?.page && sameChartMigration(marker, read.page.migration) && canWidenPool(read.section, venue)) {
        setState(shown => afterChartSourceRead(shown, key, "curve", read.section, marker));
      } else if (retry && !(read?.section.state === "unavailable" && read.section.reason.startsWith("refused:"))) {
        retryCurve = setTimeout(() => void showCurveHistory(marker, venue, false), 600);
      } else {
        setState(shown => afterChartSourceRead(shown, key, "curve", { state: "unavailable", reason: "curve-history-unavailable" }, marker));
      }
    };
    const inspectDensity = () => { void stepToDensity(densityReads, pools, () => stream.current === client); };
    // The tab's market stream hub keeps the connection through short hides and closes it after longer ones.
    const client = new ChartStream({
      pools,
      coin: coinType,
      expected,
      migration: () => committed ?? known.current,
      request: () => chartTailRequest(controls, Date.now()),
      // Live builds its page from the trade tape, which names no migration: hand it the known one.
      load: async (pool, checkpoint, supersedes) => chartReadAtLeast(
        await prefetch.first(controls, pool, checkpoint, () => readChartPool(pool, controls, atCheckpoint(dependencies, checkpoint), Date.now(), committed ?? known.current), history, supersedes),
        plotted.get(pool),
      ),
      ...(controls.range !== "live" && { newestTrade: (pool, checkpoint) => readNewestTrade(pool, atCheckpoint(dependencies, checkpoint)) }),
      onSection: (pool, section, migration, settled = false) => {
        if (stream.current !== client) return;
        const marker = committed ?? migration ?? known.current;
        known.current = marker;
        if (section.state !== "unavailable" && section.provenance.checkpoint !== null) plotted.set(pool, section.provenance.checkpoint);
        if (compact && !requestedCurve && marker && pool === venuePoolKey && !pools.includes(curvePoolKey) && sparseVenue(section)) {
          void showCurveHistory(marker, section);
        }
        history.keep(pool, controls, section, Date.now(), settled);
        densityReads.set(pool, retainChartHistory(densityReads.get(pool), section));
        inspectDensity();
        if (seed?.pools.some(([key, read]) => key === pool && read.section === section)) return;
        const name = pool === curvePoolKey ? "curve" : "venue";
        setState((shown) => {
          const current = shown.key === key ? shown : initialChart(key, chartsVenue(venuePoolKey), marker);
          return afterChartSourceRead(current, key, name, section, marker);
        });
        setRequestAt(Date.now());
      },
      livePolls: !liveScreen,
      lastPrices,
    });
    stream.current = client;
    if (pendingRange.current) densityChecked.current = false;
    client.start(seed?.pools);
    return () => {
      clearTimeout(retryCurve);
      client.stop();
      if (stream.current === client) stream.current = null;
    };
  }, [coinType, compact, controls, curvePoolKey, venuePoolKey, committed, dependencies, expected, ready, liveScreen, inspectedRef, contextRetry, prefetch, history, lastPrices]);

  const refresh = () => {
    setPending(true);
    return (stream.current?.refresh() ?? Promise.resolve()).finally(() => setPending(false));
  };

  const key = chartKey(controls);
  const { shown, plotCurve } = plotForControls(state, source, controls, committed, venuePoolKey, requestAt, compact);

  return (
    <ChartCoin.Provider value={coinType}>
    <AutomaticChartRange value={automatic}><ChartTouchInspection value={inspectTouch}>
    <div ref={host} className={styles.chartHost}
      {...gestures} {...reach}
    >
    <AllTimeHigh value={allTimeHigh}>
    <ChartView
      compact={compact}
      keepContext={compact}
      state={holding || unitHolding ? initialChart(key, shown.venue !== null, shown.migration) : shown}
      currentPrice={currentPrice}
      source={source}
      omitCurve={!plotCurve}
      quoteUsd={quoteUsd}
      tradeUsd={tradeUsd}
      marketCap={marketCap}
      unitChoice={unitChoice}
      controls={displayed}
      request={chartRequest(controls, requestAt)}
      hidden={hidden}
      pending={pending}
      livePreset={livePreset}
      onControls={change}
      onToggle={(name, shown) => setHidden((current) => (shown ? current.filter((item) => item !== name) : [...current, name]))}
      onRefresh={() => void refresh()}
      readOlder={(pool, request) => readOlderCandles(pool, request, dependencies)}
    />
    </AllTimeHigh>
    </div>
    </ChartTouchInspection></AutomaticChartRange>
    </ChartCoin.Provider>
  );
}

/**
 * The page's dollar rate, or the chart's own off a page. `holding` while that rate is still being read: the chart
 * keeps its loading frame rather than plot in the quote coin first.
 */
function useChartRate(quoteType: string | null): Readonly<{ quoteUsd: string | null; holding: boolean }> {
  const currency = useCoinPriceCurrency();
  const standalone = useQuoteUsdState(currency ? null : quoteType, { live: true });
  return currency ? { quoteUsd: currency.quoteUsd, holding: currency.pending } : { quoteUsd: standalone.rate, holding: standalone.pending };
}

/**
 * The price beside the chart, so its line and the header show and drop the same one. A price kept while live data catches
 * up stays on both: the header marks the wait. The legacy view falls back to history until its first price.
 */
function useShownPrice(poolKey: string | null, compact = false): string | null | undefined {
  const price = useChartPrice(poolKey);
  const [pricedPool, setPricedPool] = useState<string | null>(null);
  if (price && pricedPool !== poolKey) setPricedPool(poolKey);
  return price?.price ?? (compact || pricedPool === poolKey ? null : undefined);
}
