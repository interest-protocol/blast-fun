"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useQuoteUsdState } from "#web/components/social/prices/use-quote-usd.ts";

import { atCheckpoint, browserMarketDependencies } from "../blast-infra-browser";
import { canWidenPool, chartFromSnapshot, chartPoolKeys, chartReadAtLeast, chartTailRequest, readChartPool, type ChartSnapshot, type ChartSource } from "./chart-client";
import { afterChartSourceRead, allChartInterval, chartKey, tradedBuckets, chartRequest, initialChart, retainChartHistory, type ChartCandlePage, type ChartControls } from "./chart-model";
import { contextImproves, contextProbeInterval } from "./chart-context.ts";
import { readContextCandidate, snapshotTrades } from "./chart-context-read.ts";
import styles from "./Chart.module.css";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency";
import { useChartUnits } from "./chart-market-cap";
import { sameChartMigration } from "./chart-live-model";
import { ChartStream } from "./chart-stream";
import { streamNotice, streamStart, type ChartNoticeStatus } from "./chart-stream-notice";
import { useChartPrice } from "./chart-live-price";
import { useCoinChartControls, useEntryRange } from "./chart-preferences";
import { ChartView, type ChartSourceName } from "./ChartView";
import { useLiveScreen } from "../coin/LiveScreen";
import { ChartCoin } from "#web/components/charts/kline/chart-coin.ts";

function plotForControls(state: ReturnType<typeof initialChart>, source: ChartSource, controls: ChartControls, committed: ChartSource["migration"], venuePoolKey: string | null, requestAt: number) {
  const key = chartKey(controls);
  const shown = state.key === key ? state : initialChart(key, venuePoolKey !== null, committed ?? state.migration);
  const plotCurve = chartPoolKeys({ ...source, venuePoolKey, migration: shown.migration }, controls, requestAt).includes(source.curvePoolKey);
  return { shown, plotCurve };
}

/** HTTP history plus the tab's bounded same-origin market stream. */
export function CoinChart({
  source,
  compact,
  coinType,
  initialControls,
  initialSnapshot,
  livePreset,
}: Readonly<{ source: ChartSource; compact?: boolean; coinType: string; initialControls: ChartControls; initialSnapshot?: ChartSnapshot; livePreset: boolean }>) {
  const { quoteUsd: rate, holding } = useChartRate(source.quoteType ?? null);
  const { quoteUsd, tradeUsd, marketCap, holding: unitHolding, unitChoice } = useChartUnits({ compact, standaloneRate: rate });
  const [entry] = useState(initialSnapshot);
  const { controls, ready, commit, chosen, resolveAuto, applyAuto } = useCoinChartControls(compact, initialControls, true, livePreset, entry !== undefined, () => allChartInterval(source.launchAt, Date.now()));
  const [state, setState] = useState(() => chartFromSnapshot(source, initialControls, initialSnapshot));
  const [hidden, setHidden] = useState<readonly ChartSourceName[]>([]);
  const [pending, setPending] = useState(false);
  const { network, deployment } = source.expected ?? { network: null, deployment: null };
  const expected = useMemo(() => network && deployment ? { network, deployment } : null, [network, deployment]);
  const dependencies = useMemo(() => browserMarketDependencies(expected), [expected]);
  const stream = useRef<ChartStream | null>(null);
  const [streamStatus, setStreamStatus] = useState<ChartNoticeStatus>("starting");
  const liveScreen = useLiveScreen();
  const known = useRef(state.migration);
  const [requestAt, setRequestAt] = useState(entry?.readAt ?? 0);
  const handoff = useRef(entry);
  const checkpoints = useRef<{ key: string; pools: Map<string, number> } | undefined>(undefined);
  const venuePoolKey = source.venuePoolKey ?? state.migration?.venuePoolKey ?? null;
  const curvePoolKey = source.curvePoolKey;
  const currentPrice = useShownPrice(venuePoolKey ?? curvePoolKey);
  const migrationCursor = source.migration?.cursor ?? null;
  const migrationTimestamp = source.migration?.timestampMs ?? null;
  const migrationCurve = source.migration?.curvePoolKey ?? null;
  const migrationVenue = source.migration?.venuePoolKey ?? null;
  const committed = useMemo(() => migrationCursor !== null && migrationTimestamp !== null && migrationCurve !== null
    ? { cursor: migrationCursor, timestampMs: migrationTimestamp, curvePoolKey: migrationCurve, venuePoolKey: migrationVenue }
    : null, [migrationCursor, migrationTimestamp, migrationCurve, migrationVenue]);

  // A saved range this coin barely traded in opens on all history instead, once, as the server does.
  const entryRange = useEntryRange();
  const pendingRange = useRef<ChartControls | null>(null);
  const densityChecked = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const inspected = useRef(false);
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const change = (choice: ChartControls) => {
    entryRange.picked();
    pendingRange.current = null;
    densityChecked.current = true;
    stream.current?.stop();
    stream.current = null;
    handoff.current = undefined;
    const next = commit(choice);
    setState((shown) => initialChart(chartKey(next), shown.venue !== null, shown.migration));
  };

  // It decides once every pool the chart reads has answered, on their traded buckets together.
  const stepToDensity = useEffectEvent(async (reads: ReadonlyMap<string, Section<ChartCandlePage>>, pools: readonly string[], current: () => boolean) => {
    if (reads.size < pools.length || inspected.current || densityChecked.current) return;
    const sections = [...reads.values()];
    const now = Date.now();
    const width = Math.max(120, (host.current?.clientWidth ?? 360) - 72);
    const traded = sections.flatMap(section => section.state === "available" ? tradedBuckets(section.data.candles) : []);
    const wide = pendingRange.current ?? entryRange.step(controls, sections);
    pendingRange.current = wide;
    let next = wide && resolveAuto(wide);
    if (!next) {
      if (!compact || chosen || sections.some(section => section.state === "unavailable" || section.state === "stale")) return;
      densityChecked.current = true;
      const interval = contextProbeInterval(traded, controls, now, width);
      if (interval === controls.interval) return;
      next = { ...controls, interval };
    }
    densityChecked.current = true;
    const route = { ...source, venuePoolKey, migration: committed ?? known.current };
    const result = await readContextCandidate(route, next, dependencies, now, width, chosen, () => current() && !inspected.current);
    // A superseded width leaves its range choice for the replacement read.
    if (!current() || inspected.current) return;
    pendingRange.current = null;
    if (!result) return;
    const { snapshot: candidate, controls: fitted } = result;
    next = fitted;
    if (!chosen && !contextImproves(snapshotTrades(candidate), next, traded, controls, now, width)) return;
    const marker = committed ?? known.current;
    if (marker && !sameChartMigration(marker, route.migration)) return;
    if (!candidate.pools.every(([pool, read]) => canWidenPool(read.section, reads.get(pool)))) return;
    stream.current?.stop();
    stream.current = null;
    const nextState = chartFromSnapshot(route, next, candidate);
    known.current = nextState.migration;
    setState(nextState);
    handoff.current = candidate;
    setRequestAt(candidate.readAt);
    applyAuto(next);
    // The candidate was judged at this width before replacing the initial view.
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
    let layoutVersion = 0;
    const inspectDensity = () => {
      const version = layoutVersion;
      void stepToDensity(densityReads, pools, () => stream.current === client && version === layoutVersion);
    };
    const start = streamStart(setStreamStatus);
    // The tab's market stream hub keeps the connection through short hides and closes it after longer ones.
    const client = new ChartStream({
      pools,
      coin: coinType,
      expected,
      migration: () => committed ?? known.current,
      request: () => chartTailRequest(controls, Date.now()),
      // Live builds its page from the trade tape, which names no migration: hand it the known one.
      load: async (pool, checkpoint) => chartReadAtLeast(
        await readChartPool(pool, controls, atCheckpoint(dependencies, checkpoint), Date.now(), committed ?? known.current),
        plotted.get(pool),
      ),
      onSection: (pool, section, migration) => {
        if (stream.current !== client) return;
        const marker = committed ?? migration ?? known.current;
        known.current = marker;
        if (section.state !== "unavailable" && section.provenance.checkpoint !== null) plotted.set(pool, section.provenance.checkpoint);
        densityReads.set(pool, retainChartHistory(densityReads.get(pool), section));
        inspectDensity();
        if (seed?.pools.some(([key, read]) => key === pool && read.section === section)) return;
        const name = pool === curvePoolKey ? "curve" : "venue";
        setState((shown) => {
          const current = shown.key === key ? shown : initialChart(key, venuePoolKey !== null, marker);
          return afterChartSourceRead(current, key, name, section, marker);
        });
        setRequestAt(Date.now());
      },
      onStatus: (status) => { if (stream.current === client) start.status(status); },
      livePolls: !liveScreen,
    });
    stream.current = client;
    if (pendingRange.current) densityChecked.current = false;
    client.start(seed?.pools);
    let width = host.current?.clientWidth ?? 0;
    let resizeTimer = 0;
    const resize = new ResizeObserver(() => {
      const nextWidth = host.current?.clientWidth ?? width;
      if (nextWidth === width) return;
      width = nextWidth;
      layoutVersion += 1;
      window.clearTimeout(resizeTimer);
      if (inspected.current) return;
      resizeTimer = window.setTimeout(() => {
        densityChecked.current = false;
        inspectDensity();
      }, 200);
    });
    if (host.current) resize.observe(host.current);
    return () => {
      resize.disconnect();
      window.clearTimeout(resizeTimer);
      start.stop();
      client.stop();
      if (stream.current === client) stream.current = null;
    };
  }, [coinType, controls, curvePoolKey, venuePoolKey, committed, dependencies, expected, ready, liveScreen]);

  const refresh = () => {
    setPending(true);
    return (stream.current?.refresh() ?? Promise.resolve()).finally(() => setPending(false));
  };

  const key = chartKey(controls);
  const updates = streamNotice(streamStatus);
  const { shown, plotCurve } = plotForControls(state, source, controls, committed, venuePoolKey, requestAt);

  return (
    <ChartCoin.Provider value={coinType}>
    <div ref={host} className={styles.chartHost}
      onTouchStartCapture={(event) => {
        if (event.touches.length < 2 || !(event.target instanceof Element)) return;
        const plot = event.target.closest("[data-kline-plot]");
        const fingers = Array.from(event.touches).filter(touch => touch.target instanceof Node && plot?.contains(touch.target));
        if (fingers.length >= 2) inspected.current = true;
      }}
      onPointerDownCapture={(event) => {
        if (!(event.target instanceof Element) || !event.target.closest("[data-kline-plot]")) return;
        if (event.pointerType === "mouse") inspected.current = true;
        else gesture.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerMoveCapture={(event) => {
        const start = gesture.current;
        if (!start) return;
        const dx = Math.abs(event.clientX - start.x);
        const dy = Math.abs(event.clientY - start.y);
        if (Math.max(dx, dy) < 8) return;
        if (dx > dy) inspected.current = true;
        else gesture.current = null;
      }}
      onPointerUpCapture={() => { gesture.current = null; }}
      onPointerCancelCapture={() => { gesture.current = null; }}
      onWheelCapture={(event) => { if (event.target instanceof Element && event.target.closest("[data-kline-plot]")) inspected.current = true; }}
      onKeyDownCapture={(event) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) && event.target instanceof Element && event.target.closest("[data-kline-plot]")) inspected.current = true; }}
    >
    <ChartView
      compact={compact}
      state={holding || unitHolding ? initialChart(key, shown.venue !== null, shown.migration) : shown}
      // Until the stream's first price arrives, the last REST close is the price shown (while the chart is not holding for the rate).
      currentPrice={currentPrice}
      source={source}
      omitCurve={!plotCurve}
      quoteUsd={quoteUsd}
      tradeUsd={tradeUsd}
      marketCap={marketCap}
      unitChoice={unitChoice}
      controls={controls}
      request={chartRequest(controls, requestAt)}
      hidden={hidden}
      pending={pending}
      updates={updates}
      livePreset={livePreset}
      onControls={change}
      onToggle={(name, shown) => setHidden((current) => (shown ? current.filter((item) => item !== name) : [...current, name]))}
      onRefresh={() => void refresh()}
    />
    </div>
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

/** The chart's price: `undefined` until the stream's first price (the last close shows), `null` once the stream withdraws it. */
function useShownPrice(poolKey: string | null): string | null | undefined {
  const price = useChartPrice(poolKey);
  const [pricedPool, setPricedPool] = useState<string | null>(null);
  if (price && pricedPool !== poolKey) setPricedPool(poolKey);
  return price?.price ?? (pricedPool === poolKey ? null : undefined);
}
