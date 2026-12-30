"use client";

import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";

import type { AutoscaleInfoProvider, LineType } from "lightweight-charts";
import { shortUtcDate } from "#web/components/blast-ui/date-label.ts";

import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import {
  MIGRATION_LABEL_ROOM_PX,
  TradingViewChart,
  VOLUME_SCALE,
  type ChartSeries,
  type ChartHandle,
} from "./TradingViewChart";
import { exactChartScale } from "./exact-chart-scale";
import { chartData, chartTimestamp } from "./tradingview-model";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { InfoIcon } from "#web/components/blast-ui/Icons.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { comparePrices } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { dyn } from "#web/components/blast-ui/csp-style.ts";
import { readablePrice, readableUsd } from "#web/lib/market-format.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import { chartPrice } from "./chart-price";
import styles from "./PoolCandleChart.module.css";
import { candleTradeLabel, mountCandleTrade, projectCandleTrade, type CandleTrade } from "./candle-trade.ts";
import { combinedVolumes, lineCloseTime, poolLinePoints, poolPrices, sourceLineBounds } from "./candle-data";
import { migrationCaptionOffset, type ExactCandle, type ExactSeries } from "./chart-inspection-model";
import { useChartInspection } from "./use-chart-inspection";

import { saveChartPreference, useChartPreference } from "#web/components/launchpad/chart/chart-preferences.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { liveWalletMarkers, walletMarkerBadges, walletMarkers, type PlottedWalletMarker, type WalletChartTrade, type WalletRipple } from "./wallet-markers";
import { WalletChartMarkers, WalletMarkerRipple } from "./WalletChartMarkers";

const NO_WALLET_TRADES: readonly WalletChartTrade[] = [];
const coarsePointerQuery = "(pointer: coarse)";

function subscribeCoarsePointer(onChange: () => void) {
  const query = matchMedia(coarsePointerQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

type Source = DrawnSeries;
function poolTimeline(sources: readonly Source[], intervalMs: number, from?: number, to?: number, migrationAt?: number) {
  const timestamps = sources.flatMap(({ page }) =>
    page.candles.map((candle) => candle.bucketStart),
  );
  const start = from ?? Math.min(...timestamps);
  const end = to ?? Math.max(...timestamps);
  const step = intervalMs * Math.max(1, Math.ceil((end - start) / (4000 * intervalMs)));
  const timeline: number[] = [];
  if (Number.isFinite(start) && Number.isFinite(end))
    for (let at = start; at <= end; at += step) timeline.push(at);
  if (migrationAt !== undefined && migrationAt >= start && migrationAt <= end)
    timeline.push(migrationAt);
  return timeline;
}

/**
 * Keep a time slot during quiet seconds. An execution replaces its slot's
 * whitespace and keeps its raw time for crosshair and wallet alignment.
 */
function liveTimeline(sources: readonly Source[], from: number, to: number, migrationAt?: number) {
  const step = 250;
  const occupied = new Set(sources.flatMap(({ liveLine }) =>
    liveLine?.map(({ timestampMs }) => Math.floor(timestampMs / step)) ?? [],
  ));
  if (migrationAt !== undefined) occupied.add(Math.floor(migrationAt / step));
  const timeline = [from];
  for (let at = Math.ceil(from / step) * step; at < to; at += step) {
    if (!occupied.has(at / step) && at > from) timeline.push(at);
  }
  if (migrationAt !== undefined && migrationAt > from && migrationAt < to) timeline.push(migrationAt);
  timeline.push(to);
  return timeline.sort((a, b) => a - b);
}

/** `LineType.WithSteps`; the library loads lazily, so its enum is not imported. */
const STEP_LINE = 1 as LineType;

export function PoolCandleChart({
  sources,
  compact = false,
  rollingWindow,
  latestAvailable = true,
  marketChart,
  discontinuous,
  gapStatus,
  migrationAt,
  migrationLabel = "Migration",
  quoteSymbol,
  from,
  to,
  label = "Price and volume chart",
  memeDecimals = null,
  quoteDecimals = null,
  quoteUsd = null,
  marketCap = false,
  trade,
  walletTrades,
  ripple,
  preview,
}: Readonly<{
  walletTrades?: readonly WalletChartTrade[];
  ripple?: WalletRipple | null;
  sources: readonly Source[];
  trade?: CandleTrade | null;
  compact?: boolean;
  rollingWindow?: boolean;
  latestAvailable?: boolean;
  marketChart?: boolean;
  discontinuous?: boolean;
  gapStatus?: (at: number) => string;
  migrationAt?: number;
  migrationLabel?: ReactNode;
  quoteSymbol?: string;
  from?: number;
  to?: number;
  label?: string;
  memeDecimals?: number | null;
  quoteDecimals?: number | null;
  quoteUsd?: string | null;
  /** In market-cap mode, quoteUsd includes the circulating supply. */
  marketCap?: boolean;
  preview?: ReactNode;
}>) {
  const [showVolume, setShowVolume] = useState(true);
  // Always candles, on every screen and range.
  const mode = "candles" as const;
  const { showWalletTags, setWalletTags } = useWalletTags();
  const { priceAt, observe } = useChartInspection();
  const labels = usePoolLabels(compact, showVolume, migrationAt);
  const model = useMemo(
    () => poolChartModel({ sources, migrationAt, from, to, rollingWindow, marketChart, discontinuous, memeDecimals, quoteDecimals, quoteUsd, marketCap, mode, showVolume, compact, walletTrades: walletTrades ?? NO_WALLET_TRADES }),
    [sources, migrationAt, from, to, rollingWindow, marketChart, discontinuous, memeDecimals, quoteDecimals, quoteUsd, marketCap, mode, showVolume, compact, walletTrades],
  );
  const plottedSeries = useMemo(() => latestAvailable || compact ? model.series : model.series.map((series) => ({
    ...series, options: { ...series.options, lastValueVisible: false },
  })), [compact, latestAvailable, model.series]);
  const inspectedPrice = priceAt(model.pointPrices, model.pointVolumes, mode, gapStatus, rollingWindow);
  const guide = inspectedPrice?.guide;
  const hidesOwn = useHidesOwn();
  const tradeLabel = candleTradeLabel(trade, sources, memeDecimals, hidesOwn(trade?.trade.trader ?? null));
  const tradeAt = tradeLabel ? tradePlotTime(sources[tradeLabel.index]!, tradeLabel.bucketStart, mode, migrationAt) : undefined;
  const { mountTrade, projectTrade, tradeKey } = useTradeOverlay(tradeLabel, tradeAt);
  const { badges, touch, projectWalletMarkers } = useWalletChartBadges(model.markers);
  const showMarkers = showWalletTags && model.markers.length > 0;
  const project = (handle: ChartHandle, settled: boolean) => {
    projectWalletMarkers(handle);
    labels.projectLabels(handle.chart);
    projectTrade(handle, model.series, settled);
  };
  const walletToggle = <WalletTagsToggle available={Boolean(walletTrades)} checked={showWalletTags} onChange={setWalletTags} />;
  const readout = { latestAvailable, compact, rollingWindow, plotMode: mode, inspected: inspectedPrice, model, quoteSymbol, walletToggle };
  return (
    <>
      <PoolChartControls compact={compact} showVolume={showVolume} onToggleVolume={() => setShowVolume((value) => !value)} />
      <div data-chart-stage="">
        <PoolReadout {...readout} mode="line" preview={preview} />
        <div className={styles.plot} data-pool-plot="" data-coin-plot={compact || undefined}>
          <TradingViewChart
            coinAxes={compact}
            latestPrice={latestAvailable ? model.latestTag : undefined}
            livePool
            rollingWindow={rollingWindow}
            series={plottedSeries}
            intervalMs={model.intervalMs}
            timeline={model.timeline}
            priceFormatter={model.format}
            label={label}
            preview={preview}
            onProject={project}
            projectionKey={`${touch}:${tradeKey}`}
            onReady={({ chart, host, series: drawn }) => {
              configurePoolPanes(chart);
              if (compact) return observe(chart, host, drawn, mode);
            }}
          />
          <WalletMarkerRipple badges={badges} ripple={showMarkers ? ripple : null} />
          {showMarkers && <WalletChartMarkers badges={badges} />}
          <PoolPlotLabels labels={labels} volumeUnit={compact && showVolume ? quoteSymbol : undefined} guide={guide} migrationLabel={migrationLabel} />
          <span ref={mountTrade} className={styles.tradePosition} aria-hidden="true" hidden>
            <span className={styles.tradeAmount} />
          </span>
        </div>
        <PoolReadout {...readout} mode="candles" />
        {!compact && walletToggle}
      </div>
    </>
  );
}

function WalletTagsToggle({ available, checked, onChange }: Readonly<{ available: boolean; checked: boolean; onChange: (checked: boolean) => void }>) {
  if (!available) return null;
  return <label className={styles.walletToggle}>
    Wallet tags
    <Switch size="sm" aria-label="Wallet tags" checked={checked} onCheckedChange={onChange} />
  </label>;
}

function PoolChartControls({ compact, showVolume, onToggleVolume }: Readonly<{
  compact: boolean;
  showVolume: boolean;
  onToggleVolume: () => void;
}>) {
  if (compact) return null;
  return <div className={styles.controls} role="group" aria-label="Price chart controls">
    <KitButton variant="text" size="xs" aria-pressed={showVolume} onClick={onToggleVolume}>
      Volume
    </KitButton>
  </div>;
}

function useWalletTags() {
  const stored = useChartPreference("wallet-tags");
  const [selected, setSelected] = useState<boolean>();
  function setWalletTags(visible: boolean) {
    setSelected(visible);
    saveChartPreference("wallet-tags", visible ? "shown" : "hidden");
  }
  return { showWalletTags: selected ?? stored !== "hidden", setWalletTags };
}

function PoolPlotLabels({ labels, volumeUnit, guide, migrationLabel }: Readonly<{
  labels: ReturnType<typeof usePoolLabels>;
  volumeUnit?: string;
  guide?: Readonly<{ x: number; height: number }>;
  migrationLabel: ReactNode;
}>) {
  const { volumeTop, marker, markerLabel } = labels;
  return <>
    {volumeUnit && volumeTop > 0 && <span className={styles.volumeLabel} {...dyn({ top: volumeTop })}>Volume · {volumeUnit}</span>}
    {guide && <span aria-hidden="true" className={styles.inspectionGuide} data-chart-inspection-guide="" {...dyn({ left: guide.x, height: guide.height })} />}
    {marker && <span aria-hidden="true" className={styles.migration} {...dyn({ left: marker.x, height: marker.height })}>
      <span className={styles.migrationCaption} ref={markerLabel} {...dyn({ left: marker.captionOffset })}>{migrationLabel}</span>
    </span>}
  </>;
}

function useWalletChartBadges(markers: readonly PlottedWalletMarker[]) {
  const [badges, setBadges] = useState<ReturnType<typeof walletMarkerBadges>>([]);
  const touch = useSyncExternalStore(subscribeCoarsePointer, () => matchMedia(coarsePointerQuery).matches, () => false);
  const viewport = useRef<{ markers: typeof markers; geometry: string } | null>(null);

  function projectWalletMarkers(handle: ChartHandle) {
    const firstMarker = markers[0];
    if (!firstMarker) return;

    const scale = handle.chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    const { width, height } = handle.chart.paneSize(0);
    const owner = handle.series[firstMarker.seriesIndex];
    // All price series share the exact 0..100 scale. Track both axes through live updates, zoom and pan.
    const geometry = [width, height, range?.from, range?.to, owner?.priceToCoordinate(0), owner?.priceToCoordinate(100), touch].join("|");
    if (viewport.current?.markers === markers && viewport.current.geometry === geometry) return;

    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    setBadges(walletMarkerBadges(markers, width, height, rem, mark => {
      const x = scale.timeToCoordinate(mark.time);
      const y = handle.series[mark.seriesIndex]?.priceToCoordinate(mark.price);
      return x == null || y == null ? null : { x, y };
    }, touch));
    viewport.current = { markers, geometry };
  }

  return { badges, touch, projectWalletMarkers };
}

function tradePlotTime(history: Source, bucket: number, mode: "line" | "candles", migrationAt?: number) {
  if (mode === "candles") return chartTimestamp(bucket);
  const { page, opening } = history;
  const { priceFrom, priceThrough } = sourceLineBounds(history, migrationAt);
  const openingAt = bucket === page.candles[0]?.bucketStart ? opening?.timestampMs : undefined;
  return chartTimestamp(lineCloseTime(bucket, openingAt, candleIntervalMs(page.interval), priceFrom, priceThrough));
}

function useTradeOverlay(tradeLabel: ReturnType<typeof candleTradeLabel>, at?: number) {
  const overlay = useRef<ReturnType<typeof mountCandleTrade> | null>(null);
  const mountTrade = useCallback((slot: HTMLSpanElement | null) => {
    if (!slot) return;
    const label = mountCandleTrade(slot);
    overlay.current = label;
    return () => { label.hide(); overlay.current = null; };
  }, []);
  useLayoutEffect(() => {
    if (!tradeLabel) overlay.current?.hide();
  }, [tradeLabel]);
  function projectTrade(handle: ChartHandle, series: readonly ChartSeries[], settled: boolean) {
    overlay.current?.place(tradeLabel, projectCandleTrade(handle, series, tradeLabel?.index, at), settled);
  }
  return { mountTrade, projectTrade, tradeKey: tradeLabel?.cursor ?? "" };
}

function PoolReadout({ compact, plotMode, preview, walletToggle, inspected, ...values }: PoolReadoutValuesProps & Readonly<{
  compact: boolean;
  rollingWindow?: boolean;
  plotMode: "line" | "candles";
  preview?: ReactNode;
  walletToggle: ReactNode;
}>) {
  const mobilePreview = values.mode === "line" && plotMode === "candles" && Boolean(preview);
  if (!compact || (values.mode !== plotMode && !mobilePreview)) return null;
  return <div className={styles.readout} data-mode={values.mode} data-mobile-preview={mobilePreview || undefined}>
    <PoolReadoutValues {...values} inspected={mobilePreview ? undefined : inspected} />
    {walletToggle}
  </div>;
}

type PoolReadoutValuesProps = Readonly<{
  latestAvailable: boolean;
  rollingWindow?: boolean;
  inspected?: { at: number; value?: string; candle?: ExactCandle; volume?: string; gap?: string };
  model: ReturnType<typeof poolChartModel>;
  mode: "line" | "candles";
  quoteSymbol?: string;
}>;

function PoolReadoutValues({ latestAvailable, inspected, model, mode, quoteSymbol, rollingWindow }: PoolReadoutValuesProps) {
  if (inspected?.gap) return <div className={styles.lineContext}>
    <span className={styles.inspectionContext}>{inspected.gap}</span>
    <ChartTime at={inspected.at} />
  </div>;
  const unit = model.usd ? "USD" : quoteSymbol;
  if (!latestAvailable && inspected?.value === undefined && !inspected?.candle) return <PriceReadout value={null} at={null} inspected={false} cap={model.cap} />;
  if (mode === "candles") return <LatestCandleReadout inspected={inspected} model={model} unit={unit} quoteSymbol={quoteSymbol} />;
  if (inspected?.value !== undefined) return <PriceReadout at={inspected.at} value={inspected.value} inspected unit={unit} cap={model.cap} />;
  return !rollingWindow && model.latest && <PriceReadout {...model.latest} inspected={false} unit={unit} cap={model.cap} />;
}

function LatestCandleReadout({ inspected, model, unit, quoteSymbol }: Pick<PoolReadoutValuesProps, "inspected" | "model" | "quoteSymbol"> & { unit?: string }) {
  const candle = inspected ? inspected.candle : model.latestCandle;
  const at = inspected?.at ?? model.latest?.bucket;
  const volume = inspected?.volume ?? candle?.volume;
  if (at === undefined || volume === undefined) return null;
  return <CandleReadout candle={candle} volume={volume} at={at} inspected={!!inspected} unit={unit} volumeUnit={quoteSymbol} cap={model.cap} />;
}

function ChartTime({ at, prefix }: Readonly<{ at: number; prefix?: string }>) {
  const date = new Date(at * 1000);
  const iso = date.toISOString();
  const time = iso.slice(11, date.getUTCSeconds() === 0 ? 16 : 19);
  return <time className={styles.inspectionContext} dateTime={iso}>{prefix}{shortUtcDate(date)} · {time} UTC</time>;
}

function PriceReadout({ value, at, inspected, unit, cap }: Readonly<{ value: string | null; at: number | null; inspected: boolean; unit?: string; cap: boolean }>) {
  const figure = cap ? "Market cap" : "Price";
  const price = value === null ? NO_VALUE : readableFigure(value, unit, cap, inspected);
  return <>
    <div className={styles.lineContext}>
      <span className={styles.inspectionAmount}>
        <span className={styles.inspectionContext}>{inspected ? figure : "Last close"}</span>
        <span data-chart-inspected-price={inspected ? "" : undefined} data-chart-latest-price={inspected ? undefined : ""}>{price}</span>
      </span>
      {at !== null && <ChartTime at={at} />}
    </div>
    {value !== null && <ExactValues label={figure.toLowerCase()} at={at} entries={[[figure, withUnit(value, unit)]]} />}
  </>;
}

const candlePrices = [["close", "Close"], ["open", "Open"], ["high", "High"], ["low", "Low"]] as const;

function CandleReadout({ candle, volume, at, inspected, unit, volumeUnit, cap }: Readonly<{
  candle?: ExactCandle; volume: string; at: number; inspected: boolean; unit?: string; volumeUnit?: string; cap: boolean;
}>) {
  const description = cap ? "Candle market caps" : "Candle prices";
  return <>
    <div className={styles.candleContext}>
      {inspected && <span className={styles.inspectionContext}><ChartTime at={at} />{unit && ` · ${unit}`}</span>}
      <span className={styles.inspectionContext}>Volume <strong>{withUnit(chartPrice(volume, 4), volumeUnit)}</strong></span>
    </div>
    <ExactValues label={candle ? "candle values" : "volume"} at={at} entries={[
      ...(candle ? candlePrices.map(([key, name]) => [name, withUnit(candle[key], unit)] as const) : []),
      ["Volume", withUnit(volume, volumeUnit)],
    ]} />
    <dl className={styles.candleFields} aria-label={unit ? `${description} in ${unit}` : description}>
      {candlePrices.map(([key, name]) => <div key={key}>
        <dt>{name}</dt>
        <dd data-chart-inspected-price={inspected && key === "close" ? "" : undefined}
          data-chart-latest-price={!inspected && key === "close" ? "" : undefined}>{candle ? readableFigure(candle[key], undefined, cap, inspected) : "—"}</dd>
      </div>)}
    </dl>
  </>;
}

function readableFigure(value: string, unit: string | undefined, cap: boolean, inspected = false): string {
  if (cap) return readableUsd(value);
  return withUnit(inspected ? chartPrice(value, 3) : readablePrice(value), unit);
}

function withUnit(value: string, unit?: string) {
  if (unit === "USD") return `$${value}`;
  return unit ? `${value} ${unit}` : value;
}

function ExactValues({ label, at, entries }: Readonly<{
  label: string; at: number | null; entries: readonly (readonly [string, string])[];
}>) {
  const name = `View exact ${label}`;
  return <Popover.Root>
    <Popover.Trigger render={<IconButton aria-label={name} size="lg"><InfoIcon /></IconButton>} className={styles.exactTrigger} data-chart-exact-trigger="" />
    <PopoverSurface positioner={{ className: styles.exactLayer, side: "top", align: "end", sideOffset: 4 }}
      popup={{ className: styles.exactValues, "aria-label": name, "data-chart-exact-values": "" }}>
      {at !== null && <ChartTime at={at} />}
      <dl>{entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    </PopoverSurface>
  </Popover.Root>;
}

function configurePoolPanes(chart: ChartHandle["chart"]) {
  const [price, volume] = chart.panes();
  price?.setStretchFactor(4);
  volume?.setStretchFactor(1);
  volume?.priceScale(VOLUME_SCALE).applyOptions({ scaleMargins: { top: 0.15, bottom: 0 } });
}

function latestPrice(source: Source | undefined, price: (raw: string) => string) {
  const candle = source?.page.candles.at(-1);
  const carried = source?.carriedClose;
  const close = candle?.close ?? carried?.price;
  const bucket = candle?.bucketStart ?? carried?.timestampMs;
  if (close === undefined || bucket === undefined) return undefined;
  return { at: chartTimestamp(bucket), bucket: chartTimestamp(bucket), value: price(close) };
}

function usePoolLabels(compact: boolean, showVolume: boolean, migrationAt?: number) {
  const [volumeTop, setVolumeTop] = useState(0);
  const markerLabel = useRef<HTMLSpanElement>(null);
  const [marker, setMarker] = useState<Readonly<{ x: number; captionOffset: number; height?: number }> | null>(null);

  function projectLabels(chart: ChartHandle["chart"]) {
    const x =
      migrationAt === undefined
        ? null
        : chart.timeScale().timeToCoordinate(chartTimestamp(migrationAt));
    const plotWidth = chart.timeScale().width();
    const captionWidth = markerLabel.current?.offsetWidth ?? (compact ? 136 : MIGRATION_LABEL_ROOM_PX);
    const priceHeight = compact ? chart.paneSize(0).height : 0;
    const volumeHeight = compact && showVolume && chart.panes()[1] ? chart.paneSize(1).height + 1 : 0;
    if (compact && showVolume) setVolumeTop(priceHeight);
    const next = x === null || x < 0 || x >= plotWidth ? null : {
      x: Number(x),
      captionOffset: migrationCaptionOffset(x, plotWidth, captionWidth),
      height: compact ? priceHeight + volumeHeight : undefined,
    };
    // Same place keeps the same object, so per-frame projections on hover do not re-render.
    setMarker(prev => prev && next && prev.x === next.x && prev.captionOffset === next.captionOffset && prev.height === next.height ? prev : next);
  }

  return { volumeTop, markerLabel, marker, projectLabels };
}

function scaledWalletMarkers(trades: readonly WalletChartTrade[], history: Source, mode: "line" | "candles", seriesIndex: number,
  interval: number, priceFrom: number, priceThrough: number, coordinate: (raw: string) => number): PlottedWalletMarker[] {
  if (!trades.length) return [];
  const { page, opening, liveTrades } = history;
  if (liveTrades) return liveWalletMarkers(trades, liveTrades, page.poolKey, seriesIndex, coordinate);
  const markers = walletMarkers(trades, page, bucket => mode === "candles" ? bucket :
    lineCloseTime(bucket, bucket === page.candles[0]?.bucketStart ? opening?.timestampMs : undefined, interval, priceFrom, priceThrough));
  return markers.map(marker => {
    const { low, high, close } = marker.candle;
    const raw = mode === "line" ? close : marker.side === "buy" ? low : high;
    return { ...marker, seriesIndex, price: coordinate(raw) };
  });
}

function latestPoolMarker(latest: ReturnType<typeof latestPrice>, points: readonly ExactSeries[], coordinate: (price: string) => number, usd: boolean, cap: boolean) {
  const seriesIndex = points.findLastIndex((source) => source.times.length > 0);
  if (!latest || seriesIndex === -1) return {};
  return {
    latestCandle: points[seriesIndex]?.candles?.get(latest.bucket),
    latestTag: { seriesIndex, price: coordinate(latest.value), label: readableFigure(latest.value, usd ? "USD" : undefined, cap) },
  };
}

function candleClosePoints(sources: readonly Source[], migrationAt?: number) {
  return sources.map(history => {
    const { page } = history;
    const { priceFrom } = sourceLineBounds(history, migrationAt);
    return page.candles.map(candle => ({ timestampMs: Math.max(candle.bucketStart, priceFrom), price: candle.close }));
  });
}

type LinePoint = Readonly<{ timestampMs: number; price: string | null }>;

function poolPriceSeries({ sources, lines, compact, mode, migrationAt, walletTrades, price, quantity, scale, autoscaleInfoProvider, pointsOnly, stepped }: Readonly<{
  sources: readonly Source[];
  lines: readonly (readonly LinePoint[])[];
  compact: boolean;
  mode: "line" | "candles";
  migrationAt?: number;
  walletTrades: readonly WalletChartTrade[];
  price: (raw: string) => string;
  quantity: (raw: bigint) => string;
  scale: ReturnType<typeof exactChartScale>;
  autoscaleInfoProvider: AutoscaleInfoProvider;
  pointsOnly: boolean;
  /** Live: the price holds until the next execution changes it. */
  stepped: boolean;
}>) {
  const pointPrices: ExactSeries[] = [];
  const up = compact ? "var(--coin-chart-up)" : "var(--up)";
  const down = compact ? "var(--coin-chart-down)" : "var(--down)";
  const lineStyle = compact || pointsOnly || stepped ? { lineColor: "var(--ink)", topColor: "transparent", bottomColor: "transparent" } : {};
  // The newest source owns the latest readout (after migration, the venue).
  const tagged = sources.findLastIndex(({ page, carriedClose }) => page.candles.length > 0 || carriedClose);
  const markers: PlottedWalletMarker[] = [];
  let seriesIndex = 0;
  const series: ChartSeries[] = sources.flatMap((history, sourceIndex) => {
    const { source, page } = history;
    const { priceFrom, priceThrough } = sourceLineBounds(history, migrationAt);
    const interval = candleIntervalMs(page.interval);
    markers.push(...scaledWalletMarkers(walletTrades, history, mode, seriesIndex, interval, priceFrom, priceThrough, raw => scale.coordinate(price(raw))));
    const points = new Map<number, string>();
    const candles = compact && mode === "candles" ? new Map<number, ExactCandle>() : undefined;
    const pointValue = (at: number, raw: string) => {
      const value = price(raw);
      if (compact) points.set(chartTimestamp(at), value);
      return scale.coordinate(value);
    };
    const bodyColor = !compact && source === "venue" ? { upColor: "transparent", downColor: "transparent" } : { upColor: up, downColor: down };
    const tag = compact || sourceIndex !== tagged ? { lastValueVisible: false } : {};
    const line = lines[sourceIndex];
    if (mode === "line" && !line.length) return [];
    const priceSeries: ChartSeries[] =
      mode === "line"
        ? [
            {
              type: "Area" as const,
              data: chartData(stepped ? steppedLineData(line, pointValue) : line.map(({ timestampMs, price: raw }) => raw === null
                ? { time: chartTimestamp(timestampMs) }
                : { time: chartTimestamp(timestampMs), value: pointValue(timestampMs, raw) })),
              options: {
                priceLineVisible: false,
                ...tag,
                ...lineStyle,
                ...(stepped ? { lineType: STEP_LINE } : {}),
                lineVisible: !pointsOnly,
                pointMarkersVisible: pointsOnly || (!stepped && line.length === 1),
                autoscaleInfoProvider,
              },
            },
          ]
        : [
            {
              type: "Candlestick" as const,
              data: chartData(
                page.candles.map((candle) => {
                  const time = chartTimestamp(candle.bucketStart);
                  const open = price(candle.open);
                  const high = price(candle.high);
                  const low = price(candle.low);
                  const close = price(candle.close);
                  candles?.set(time, { open, high, low, close, volume: quantity(candle.volumeQuote) });
                  return { time, open: scale.coordinate(open), high: scale.coordinate(high), low: scale.coordinate(low), close: scale.coordinate(close) };
                }),
              ),
              options: {
                ...bodyColor,
                borderUpColor: up,
                borderDownColor: down,
                wickUpColor: up,
                wickDownColor: down,
                autoscaleInfoProvider,
                priceLineVisible: false,
                ...tag,
              },
            },
          ];
    if (compact) {
      pointPrices.push({ values: points, candles, times: priceSeries[0].data.map((point) => Number(point.time)) });
    }
    seriesIndex += priceSeries.length;
    return priceSeries;
  });
  // Live dots each priced execution on its step trace. They come after every
  // price series so indices (wallet markers, exact prices) stay on the trace,
  // and one exists with each trace, even when empty, so a trade entering a
  // quiet window does not remount the chart.
  if (stepped && mode === "line") {
    series.push(...sources.flatMap((history, sourceIndex): ChartSeries[] => lines[sourceIndex].length ? [{
      type: "Line" as const,
      data: chartData((history.liveTrades ?? []).flatMap(({ timestampMs, price: raw }) =>
        raw === null ? [] : [{ time: chartTimestamp(timestampMs), value: scale.coordinate(price(raw)) }])),
      options: {
        color: "var(--ink)", lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2.5,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider,
      },
    }] : []));
  }
  return { series, pointPrices, markers, tagged, up, down };
}

const HIDDEN_RUN = { lineColor: "transparent" } as const;

/**
 * A step trace with real breaks. The chart drops gap rows and joins their
 * neighbours, and a step takes its flat run from the earlier point and its
 * rise from the later one. So the run into an unpriced execution is hidden,
 * and a hidden point just before the next price hides the rise into it. Gap
 * rows stay, so an inspected time inside the break reads no price. Rows in
 * the same millisecond collapse to the last first, as the chart would, so a
 * break shares its time with a price only as the break.
 */
function steppedLineData(trace: readonly LinePoint[], pointValue: (at: number, raw: string) => number) {
  const line = [...new Map(trace.map((point) => [point.timestampMs, point])).values()];
  return line.flatMap(({ timestampMs, price: raw }, index) => {
    const time = chartTimestamp(timestampMs);
    if (raw === null) return [{ time }];
    const value = pointValue(timestampMs, raw);
    const point = line[index + 1]?.price === null ? { time, value, ...HIDDEN_RUN } : { time, value };
    if (index === 0 || line[index - 1]?.price !== null) return [point];
    return [{ time: chartTimestamp(timestampMs - 0.5), value, ...HIDDEN_RUN }, point];
  });
}

function priceLines(sources: readonly Source[], options: Readonly<{
  mode: "line" | "candles"; rollingWindow?: boolean; marketChart?: boolean; migrationAt?: number; to?: number;
}>) {
  if (options.mode === "candles") return [];
  if (options.rollingWindow) return sources.map(({ liveLine }) => liveLine ?? []);
  if (options.marketChart) return candleClosePoints(sources, options.migrationAt);
  return poolLinePoints(sources, options.migrationAt, options.to);
}

function chartTimeline(sources: readonly Source[], { mode, intervalMs, from, to, rollingWindow, migrationAt }: Readonly<{
  mode: "candles" | "line"; intervalMs: number; from?: number; to?: number; rollingWindow?: boolean; migrationAt?: number;
}>) {
  // Sub-minute candles already carry their timestamps. Each extra slot would separate trades on a quiet coin.
  if (mode === "candles" && intervalMs < 60_000) return [];
  if (rollingWindow && from !== undefined && to !== undefined) return liveTimeline(sources, from, to, migrationAt);
  return poolTimeline(sources, intervalMs, from, to, migrationAt);
}

function poolChartModel({
  sources, migrationAt, from, to, rollingWindow, marketChart, discontinuous, memeDecimals, quoteDecimals, quoteUsd, marketCap, mode, showVolume, compact, walletTrades,
}: Readonly<{
  walletTrades: readonly WalletChartTrade[];
  sources: readonly Source[];
  migrationAt?: number;
  from?: number;
  to?: number;
  rollingWindow?: boolean;
  marketChart?: boolean;
  discontinuous?: boolean;
  memeDecimals: number | null;
  quoteDecimals: number | null;
  quoteUsd: string | null;
  marketCap: boolean;
  mode: "candles" | "line";
  showVolume: boolean;
  compact: boolean;
}>) {
  const { usd, price } = poolPrices(memeDecimals, quoteDecimals, quoteUsd);
  const cap = usd && marketCap;
  const quantity = (value: bigint) =>
    shiftDecimal(value.toString(), -(quoteDecimals ?? 0));
  const lines = priceLines(sources, { mode, rollingWindow, marketChart, migrationAt, to });
  const prices = mode === "line"
    ? lines.flatMap((points) => points.flatMap((point) => point.price === null ? [] : [price(point.price)]))
    : sources.flatMap(({ page }) => page.candles.flatMap((candle) => [candle.open, candle.high, candle.low, candle.close].map(price)));
  const scale = exactChartScale(prices);
  // Coordinates span 0-100 over every drawn price. Live fits all of them: a
  // step held from left of the view still draws its run, which the native fit
  // (points in view only) would push off the pane.
  const autoscaleInfoProvider: AutoscaleInfoProvider = scale.flat || rollingWindow
    ? () => ({ priceRange: { minValue: 0, maxValue: 100 } })
    : (original) => original();
  const volumes = combinedVolumes(
    sources.flatMap(({ page }) =>
      page.candles.map((candle) => ({
        at: candle.bucketStart,
        volume: quantity(candle.volumeQuote),
        down: comparePrices(candle.close, candle.open) < 0,
      })),
    ),
  );
  const volume = exactChartScale([
    "0",
    ...volumes.map((point) => point.volume),
  ]);
  const intervalMs = candleIntervalMs(sources[0]?.page.interval ?? "1m");
  const timeline = chartTimeline(sources, { mode, intervalMs, from, to, rollingWindow, migrationAt });
  const { series, pointPrices, markers, tagged, up, down } = poolPriceSeries({
    sources, lines, compact, mode, migrationAt, walletTrades, price, quantity, scale, autoscaleInfoProvider,
    pointsOnly: !rollingWindow && Boolean(discontinuous), stepped: Boolean(rollingWindow),
  });
  const latest = rollingWindow ? undefined : latestPrice(sources[tagged], price);
  if (showVolume)
    series.push({
      type: "Histogram",
      pane: 1,
      data: chartData(
        volumes.map((point) => ({
          time: chartTimestamp(point.at),
          value: volume.coordinate(point.volume),
          color: point.color === "var(--up)" ? up : point.color === "var(--down)" ? down : point.color,
        })),
      ),
      options: {
        // Its own unlabelled scale: no volume tick crowds the price axis above (audit F40).
        priceScaleId: VOLUME_SCALE,
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: {
          type: "custom",
          minMove: 0.000001,
          formatter: (value: number) => volume.format(value, 4),
        },
      },
    });
  return {
    series,
    timeline,
    intervalMs,
    pointPrices,
    markers,
    latest,
    pointVolumes: new Map(volumes.map(({ at, volume }) => [Number(chartTimestamp(at)), volume])),
    ...latestPoolMarker(latest, pointPrices, scale.coordinate, usd, cap),
    usd,
    cap,
    format: (value: number, significant?: number) => {
      // The axis asks for more digits when adjacent compact labels collide.
      if (cap && significant === undefined) return readableUsd(scale.valueAt(value));
      return `${usd ? "$" : ""}${scale.format(value, significant ?? (compact ? 3 : undefined), compact)}`;
    },
  };
}
