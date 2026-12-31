"use client";

import { dispose, init, type AxisRange, type AxisTick, type Chart, type DeepPartial, type IndicatorCreate, type IndicatorCreateTooltipDataSourceParams, type KLineData, type Period, type Styles, type VisibleRange } from "klinecharts";
import { useCallback, useContext, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { ChartLastTrade } from "#web/components/launchpad/chart/ChartLastTrade.tsx";
import { ChartTradeContext } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { LevelControls } from "#web/components/launchpad/chart/use-trade-levels.ts";
import { MINUS, NO_VALUE } from "@blast/core/web/format.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { dyn } from "#web/components/blast-ui/csp-style.ts";
import { livePriceMove } from "#web/components/launchpad/chart/chart-live-model.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import type { OlderCandles } from "#web/components/launchpad/chart/use-older-seconds.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import { useTurnedPhone } from "../turned-phone.ts";
import { desktopChartInput, useMobileChartLayout, useNarrowChart } from "../use-mobile-chart-layout.ts";
import { channels, gridColor, groundOf, tokenColors } from "../chart-colors.ts";
import { usePageTheme } from "../use-page-theme.ts";
import { useCandleTap, useMomentMark } from "./use-chart-focus.ts";
import { poolPrices } from "../candle-data.ts";
import type { CandleTrade } from "../candle-trade.ts";
import {
  axisWith, heikinAshi, INSPECTED_BARS, barChanges, chartBarFit, initialBarEnd, recentBarCount, barTone, chartZone, dailyCandles, shownTicks, capDecimals, capLabels, capTickLabels, chartDate, fewerTicks, liveBars, onAxis, priceMarks, steadyAxisRange, FLOOR_VOLUME_SHARE, HIGH_MARK_PX, LIVE_AXIS_SHARE, foldTrades, PANE_LAYOUT, paneGaps, plotHeightFor, priceParts, pricePrecision, ticksInside, volumeText,
  type Bar, type FoldedTrade,
} from "./kline-model.ts";
import { atPeaks, barReader, dollarBars, keepClosings, opensAtTrade, preciseDollars, provenHigh, tradedSpan, withClosings, type DollarPeak, type KeptClosings } from "./candle-bars.ts";
import { BLAST_CONTINUITY, BLAST_FLOOR_VOLUME, BLAST_GRADUATION, BLAST_KEY_LEVEL, BLAST_MARKET_CAP_AXIS, BLAST_USD_PRICE_AXIS, longCapText, marketCapLabel, registerPriceAxes, registerStudies, unitText, type FloorVolumeColors } from "./kline-studies.ts";
import { axisUnit, logPlace, logTicks, lowestPrice, percentPlaces, percentText, percentTicks, scaledAxis, scaledRange, type PriceScale } from "./price-scale.ts";
import { subscriptZeros } from "#web/lib/market-format.ts";
import { BUBBLE_SIZE, BubbleStage, PHONE_BUBBLE_SIZE, PeopleBubbles, useBarPeople } from "./PeopleBubbles.tsx";
import { LandedRows, TradeFloats, type FloatAnchor } from "./TradeFloats.tsx";
import { floatRoom } from "./trade-floats.ts";
import { signal, useSignal, type Signal } from "./signal.ts";
import { createSignalStore, type SignalStore } from "./signal-store.ts";
import { ChartAlerts } from "./ChartAlerts.tsx";
import { registerAlerts, type AlertPaint } from "./alert-studies.ts";
import { candleGlide, type CandleGlide } from "./candle-glide.ts";
import { chipPlace, chipRows, chipStart } from "./last-trade-chip.ts";
import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { TraderSignals } from "#web/components/blast-ui/blocks/coin/TraderSignals.tsx";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { TraderWallet } from "#web/components/launchpad/activity/TraderWallet.tsx";
import { BLAST_LEVELS, BLAST_PRICE_NOW, drawnNameBoxes, namesFrom, ticksUnderTags, type KeyName } from "./level-study.ts";
import { prefersReducedMotion, stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { LandedFloats, AutomaticChartRange, ChartGoal, ChartIndicators, ChartIndicatorSettings, ChartLevels, ChartOlder, ChartPicture, ChartPriceAxis, ChartReset, ChartStyle, CoinPageRanges, FirstFullDay, QuoteCoinType, ShowGraduated, usePriceScale } from "./chart-coin.ts";
import { CHART_INDICATORS, INDICATOR_PANE, indicatorParamsOf, indicatorRoom, type ChartIndicatorId, type IndicatorSettings } from "#web/components/blast-ui/blocks/coin/chart-indicators.ts";
import { STYLE_TYPES, type ChartStyleId } from "#web/components/blast-ui/blocks/coin/chart-styles.ts";
import { KEY_LEVEL_LABELS, KeyLevels, NameChartHigh, type KeyLevel } from "./key-levels.ts";
import { ChartPeopleTrades } from "./chart-people-trades.ts";
import { TradeCount } from "./TradeCount.tsx";
import { signalHitSize } from "./trader-marks.ts";
import { bubbleFootroom, bubbleHeadroom, tradeMarkerInset } from "./people-bubbles.ts";
import { ChartTouchInspection } from "./chart-inspection.ts";
import type { PlotScale } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import { rootFontSize, useChartDrawings } from "./use-chart-drawings.tsx";
import { registerDrawings, type DrawingPaint } from "./drawing-studies.ts";
import { bindKLineMouse, drawingPointer } from "./chart-mouse.ts";
import { bindChartTouch } from "./chart-touch.ts";
import { MinTrade, marksNote, type MinTradeSize } from "./marker-filter.ts";
import { attachTraders, MarkerUnitsContext, sizedLevels, type MarkerUnits } from "./trade-detail.ts";
import { useNewestTrades, useWalletTrades } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { useCirculating } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { AllTimeHigh, type LifetimeHigh } from "#web/components/launchpad/chart/use-all-time-high.ts";
import { ChartLegend } from "#web/components/blast-ui/blocks/coin/ChartLegend.tsx";
import styles from "./KLineCoinChart.module.css";

/** A group fill's wallet on its card: copy it, or open it on the explorer. */
const traderWallet = (address: string) => <TraderWallet address={address} />;

const PERIODS: Readonly<Record<CandleInterval, Period>> = {
  "1s": { type: "second", span: 1 }, "15s": { type: "second", span: 15 }, "30s": { type: "second", span: 30 },
  "1m": { type: "minute", span: 1 }, "5m": { type: "minute", span: 5 }, "15m": { type: "minute", span: 15 }, "30m": { type: "minute", span: 30 },
  "1h": { type: "hour", span: 1 }, "4h": { type: "hour", span: 4 }, "12h": { type: "hour", span: 12 },
  "1d": { type: "day", span: 1 }, "1w": { type: "week", span: 1 },
};

const GRADUATION_GROUP = "graduation";
const KEY_LEVEL_GROUP = "key-levels";
/** Trades the history has not caught up with yet; older ones are dropped. */
const MAX_PENDING_TRADES = 500;

/** The volume pane's id, as KLineCharts names an indicator's own pane. */
const VOLUME_PANE = "pane_VOL";
/** A phone's volume bars, on the price pane's floor. */
const FLOOR_VOLUME = "FLOOR_VOLUME";
/** Px between the tallest floor volume bar and the lowest candle. */
const FLOOR_CLEARANCE = 8;
/** Px always free over the highest price. */
const EDGE = 12;
/** The least share of the price pane the visible prices fill (Jose, 2026-12-30). */
const PRICE_SHARE = .7;

/** Px kept free between Live's newest candle and the price axis, where each buy and sell shows beside it. */
const LIVE_LANE = { phone: 80, desktop: 104 } as const;

type ManualPriceAxis = Readonly<{ range: AxisRange; axisWidth: number }>;

function visibleAnchor(current: Chart, preserve: boolean) {
  if (!preserve) return { anchor: undefined, anchorX: 0 };
  const oldData = current.getDataList();
  const right = Math.min(oldData.length - 1, Math.max(0, Math.ceil(current.getVisibleRange().realTo) - 1));
  const anchor = oldData[right];
  const anchorX = anchor ? (current.convertToPixel({ timestamp: anchor.timestamp }, { paneId: "candle_pane" }) as { x: number }).x : 0;
  return { anchor, anchorX };
}

function needsInitialFit(fitted: boolean, joined: boolean, hasPriceRange: boolean, barCount: number, moved: boolean) {
  return (!fitted || (joined && !hasPriceRange)) && barCount > 0 && !moved;
}

function sameHistoricalWindow(interval: CandleInterval, shown: readonly Bar[], bars: readonly Bar[]) {
  return interval !== "1s" && desktopChartInput()
    && shown[0]?.timestamp === bars[0]?.timestamp && shown.at(-1)?.timestamp === bars.at(-1)?.timestamp;
}

function correctionAnchor(chart: Chart, preserve: boolean, restoreFit: boolean, manual: boolean, bars: readonly Bar[]) {
  const saved = visibleAnchor(chart, preserve || restoreFit);
  // A plain wheel zoom follows the newest bar. Only a reader inspecting history keeps the old timestamp.
  if (preserve && !manual && saved.anchor && newestInView(chart)) {
    return { anchor: bars.at(-1), anchorX: saved.anchorX };
  }
  return saved;
}

type OriginalBars = Readonly<{ basis: string; bars: readonly Bar[] }>;

/** Keep quote prices for inspected candles after they leave the rolling window. A change of
 * units redraws those candles from the originals, even when the axis precision stays the same. */
function chartHistory(original: OriginalBars, basis: string, raw: readonly Bar[], styleChanged: boolean) {
  const changed = basis !== original.basis;
  return {
    comparable: (shown: readonly Bar[], before: string, from: string) => changed || styleChanged ? [] : stillPlotted(shown, before, from),
    previous: (shown: readonly Bar[], inspecting: boolean, revalue: (bars: readonly Bar[]) => readonly Bar[]) =>
      inspecting && changed ? revalue(original.bars) : shown,
    keep(plotted: readonly Bar[]): OriginalBars {
      const passed = plotted.length - raw.length;
      return { basis, bars: passed > 0 ? [...original.bars.slice(0, passed), ...raw] : raw };
    },
  };
}

/** Whether the viewer moved off the newest candles, or holds one that left the range. The arrows can do that with the newest in view. */
function readsPast(chart: Chart, moved: boolean, held: number | null, bars: readonly Bar[]) {
  return (moved && !newestInView(chart)) || (held !== null && bars.length > 0 && held < bars[0]!.timestamp);
}

function correctedHistory(shown: readonly Bar[], bars: readonly Bar[], inspecting: boolean) {
  // A correction can reset the series before compaction. Retain the inspected prefix until Latest.
  const cut = inspecting && bars.length ? shown.findIndex(bar => bar.timestamp >= bars[0]!.timestamp) : -1;
  return cut > 0 && cut <= INSPECTED_BARS ? [...shown.slice(0, cut), ...bars] : bars;
}

function keepAnchor(chart: Chart, anchor: KLineData | undefined, anchorX: number) {
  if (!anchor) return;
  const { timestamp } = anchor;
  const { x } = chart.convertToPixel({ timestamp }, { paneId: "candle_pane" }) as { x: number };
  if (x !== anchorX) chart.scrollByDistance(anchorX - x);
}

export type KLineCoinChartProps = Readonly<{
  sources: readonly DrawnSeries[];
  interval: CandleInterval;
  memeDecimals: number | null;
  quoteDecimals: number | null;
  /** USD per quote coin; with it the chart is in USD. With `marketCap`, that rate times the supply in circulation. */
  quoteUsd: string | null;
  /** USD per quote coin for each trader's dollar size; `quoteUsd` when absent. */
  tradeUsd?: string | null;
  /** The axis, crosshair, last-price line and readout show market cap in USD. */
  marketCap?: boolean;
  /** The quote coin's symbol, the unit of volume. */
  quoteSymbol: string;
  latestAvailable: boolean;
  label: string;
  /** Show the traders' bubbles on their bars; the page owns the switch. */
  traders: boolean;
  trade?: CandleTrade | null;
  /** When the coin left its curve for a pool, marked with a line. */
  migrationAt?: number;
}>;

/**
 * Volume sits on the price pane's floor, so price, volume and the time axis fit a short window together. Charts off
 * the coin page keep their own pane unless they are on a phone or above a stacked ticket.
 */
function useFloorVolume(mobile: boolean) {
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  const coinPage = useContext(CoinPageRanges) !== null;
  return mobile || coinPage || stacked;
}

function useChartReadout() {
  const phone = usePhoneLayout();
  const candleTrade = useContext(ChartTradeContext)?.placement === "candle";
  // A coin's page says its last trade in the row under the chart, clear of the candles.
  const inRow = useContext(CoinPageRanges) !== null;
  const showPrint = candleTrade && !phone && !inRow;
  return { phone, showPrint };
}

function chartScale(bars: readonly Bar[], marketCap: boolean, dollar: boolean, seconds: boolean, scale: PriceScale) {
  const precision = pricePrecision(bars, marketCap ? 0 : 2, seconds ? 5 : 4);
  const unit = marketCap ? BLAST_MARKET_CAP_AXIS : dollar ? BLAST_USD_PRICE_AXIS : "normal";
  return { precision, axisName: scaledAxis(unit, scale) };
}

/** The first candle on screen. The library's range has one more before it, and counts none of the room after the newest. */
function firstInView(chart: Chart): number {
  const { realFrom, realTo } = chart.getVisibleRange();
  const last = Math.min(chart.getDataList().length, realTo) - 1;
  const half = chart.getBarSpace().halfGapBar;
  let index = Math.max(0, realFrom);
  while (index < last && ([chart.convertToPixel([{ dataIndex: index }], { paneId: "candle_pane" })].flat()[0]?.x ?? 0) + half <= 0) index++;
  return index;
}

/**
 * What a percent axis starts from, the actual close of the first candle in view (0 without one), and the lowest price
 * above zero in view or on its way (`now`). `actual`: the bars in the axis's unit, before any smoothing.
 */
function pricesInView(chart: Chart, scale: PriceScale, actual: readonly Bar[], now: readonly (number | null | undefined)[]) {
  if (scale === "plain") return { base: 0, lowest: 0 };
  const first = firstInView(chart);
  if (scale === "percent") return { base: Math.max(0, actual[first]?.close ?? 0), lowest: 0 };
  return { base: 0, lowest: lowestPrice(chart.getDataList().slice(first, chart.getVisibleRange().realTo), now) };
}

function axisTicks(scale: PriceScale, even: readonly AxisTick[], range: AxisRange, height: number, base: number, write: (price: number) => string) {
  if (scale === "percent") return base > 0 ? percentTicks(even, range) : [];
  return scale === "log" ? logTicks(range, height, even, write) : even;
}

/** The crosshair's percent: one decimal finer than the axis, and none without a price to count from. */
const percentReader = (axis: Readonly<{ base: number; places: number }>) => ({
  displayValueToText: (value: number) => axis.base > 0 ? percentText(value, Math.min(6, Math.max(2, axis.places + 1))) : NO_VALUE,
});

/** Tell the row under the chart whether the axis follows the candles, and let it hold the axis or give it back. */
function useAxisControl(chart: RefObject<Chart | null>, axis: RefObject<Readonly<{ build: () => void }> | null>, held: Signal<ManualPriceAxis | null>) {
  const { follows, control } = useContext(ChartPriceAxis) ?? {};
  useEffect(() => {
    if (!follows) return;
    const tell = () => follows(!held.get());
    tell();
    return held.subscribe(tell);
  }, [follows, held]);
  useImperativeHandle(control, () => (auto) => {
    const range = auto ? null : chart.current?.getYAxes({ paneId: "candle_pane" })[0]?.getRange();
    if (range === undefined) return;
    held.set(range && { range, axisWidth: chart.current?.getSize("candle_pane", "yAxis")?.width ?? 0 });
    axis.current?.build();
  });
}

/** Go to the date that was asked for, once the candles reach back to it. `leave`: the chart stops following the newest one. */
function useGoal(chart: RefObject<Chart | null>, bars: readonly Bar[], interval: CandleInterval, leave: () => void) {
  const asking = useContext(ChartGoal);
  const goal = asking?.goal;
  const waiting = asking?.waiting ?? false;
  const readsOlder = useEffectEvent(() => asking?.older() ?? false);
  const arrived = useEffectEvent((candle: number) => {
    leave();
    asking?.done(candle);
  });
  const reached = useRef<typeof goal>(undefined);
  useEffect(() => {
    if (!goal || reached.current === goal || !bars.length) return;
    if (bars[0]!.timestamp > goal.at && readsOlder()) return;
    // The new candles are fitted in microtasks. Move once they are.
    const frame = requestAnimationFrame(() => {
      const current = chart.current;
      if (!current) return;
      reached.current = goal;
      arrived(centreOn(current, goal.at, interval));
    });
    return () => cancelAnimationFrame(frame);
  }, [chart, goal, waiting, bars, interval]);
}

/** One line of figures over the top of a phone's plot, in px: the candles start under it. A candle being read has a second line, over them. */
const PHONE_FIGURES = 20;
/** On the narrowest phones the prices take a row more (`KLineCoinChart.module.css`, 22rem). */
const NARROW_FIGURES = 36;
/** From this height of its prices, px, a phone's plot has room for the highest candle's mark under the figures: full screen. */
const TALL_PLOT = 320;

/** The room a coin page's figures take over a phone's plot, in px. Elsewhere they have a row of their own. */
function usePhoneFigures(phone: boolean): number {
  const page = useContext(CoinPageRanges) !== null;
  const turned = useTurnedPhone();
  const narrow = useNarrowChart();
  if (!page || !(phone || turned)) return 0;
  return narrow ? NARROW_FIGURES : PHONE_FIGURES;
}

/** Put the candle that holds `at` in the middle of the plot, or the first one after it when none does, and say which that is. */
function centreOn(chart: Chart, at: number, interval: CandleInterval): number {
  const bars = chart.getDataList();
  const next = bars.findIndex(({ timestamp }) => timestamp + candleIntervalMs(interval) > at);
  const index = next < 0 ? bars.length - 1 : next;
  const width = chart.getSize("candle_pane", "main")?.width ?? 0;
  chart.scrollToDataIndex(index + Math.floor(width / chart.getBarSpace().bar / 2));
  return bars[index]!.timestamp;
}

function chartSpacing({ phone, figures, touch, volumePane, priceHeight, showPrint }: Readonly<{
  /** `figures`: px the prices written over a phone's plot take. */
  phone: boolean; figures: number; touch: boolean; volumePane: boolean; priceHeight: number; showPrint: boolean;
}>) {
  // Room at both ends of the prices for a trader's bubble and its gap, held whether or not one is drawn: turning an
  // overlay on, or a trade arriving, never moves a candle (Jose, 2026-12-23). So a sell stands over its candle and a buy
  // under it; only a dragged or zoomed price axis leaves a bubble its candle's other side (`layoutBubbles`).
  // A phone's floor volume bars keep their own room under the lowest price, and its buys stand in it.
  const floor = volumePane ? 16 : Math.ceil(priceHeight * FLOOR_VOLUME_SHARE) + FLOOR_CLEARANCE;
  // OHLC has its own row outside the canvas, except on a phone's coin page. Else only the last trade and graduation sit over the plot.
  // The highest candle's mark stands under them where the plot can spare its row.
  const written = figures && figures + (priceHeight >= TALL_PLOT ? HIGH_MARK_PX : 0);
  const face = phone ? PHONE_BUBBLE_SIZE : BUBBLE_SIZE;
  const room = bubbleHeadroom(face, touch ? 44 : face);
  const foot = phone ? Math.max(10, bubbleFootroom(face, touch ? 44 : face) - floor) : room;
  const print = showPrint ? 56 : 0;
  // The candles come first: together these leave them `PRICE_SHARE` of the pane, and each gives way by the same share.
  const spare = Math.max(0, priceHeight * (1 - PRICE_SHARE) - EDGE - floor);
  const given = Math.min(1, spare / (Math.max(0, print - EDGE) + room + foot));
  const bubbleInset = Math.floor(print * given);
  return { floor, under: floor + Math.floor(foot * given), top: Math.max(EDGE, bubbleInset, written - Math.floor(room * given)), bubbleInset, traderRoom: Math.floor(room * given) };
}

/** Where the last trade's chip points: the newest traded bar in view. A flat gap candle has no execution. */
function lastPrint(chart: Chart, visible: readonly Readonly<{ timestamp: number; high: number; volume: number }>[]): PrintAnchor | null {
  const last = visible.findLast(bar => bar.volume > 0);
  if (!last) return null;
  const { x, y } = chart.convertToPixel({ timestamp: last.timestamp, value: last.high }, { paneId: "candle_pane" }) as { x: number; y: number };
  return Number.isFinite(x) && Number.isFinite(y) ? { timestamp: last.timestamp, x, y } : null;
}

/** Where the line names in the chip's rows start; null when there are none. A name at the left edge (`clearOfCandles`) counts once the chip reaches it. */
function printLimit(chart: Chart, anchor: PrintAnchor | null, names: readonly KeyName[], y: (value: number) => number | null, rem: number): number | null {
  const pane = chart.getSize("candle_pane", "main");
  const { top, bottom } = chipRows(rem);
  if (!pane) return null;
  const boxes = drawnNameBoxes(chart, names, value => y(value) ?? 0, pane);
  return namesFrom(boxes.filter(box => box.right > Math.min(pane.width / 2, chipStart(anchor?.x ?? pane.width, rem))), top, bottom);
}

/** Draws the changed bars: the newest one glides to its price from where `before`, the last bar drawn, left it. */
function drawBars(changed: readonly Bar[], before: Bar | undefined, push: (bar: KLineData) => void, glide: CandleGlide | null) {
  const newest = changed.at(-1);
  // Bars drawn before the newest one must not overtake a candle still on its way.
  if (changed.length > 1) glide?.settle();
  for (const bar of changed.slice(0, -1)) push({ ...bar });
  if (newest) glide?.to(newest, changed.at(-2) ?? before);
}

/** Only the plotted values change with candle style. Keep the unmodified bars for corrections and price marks. */
function candleDisplay(smoothed: boolean, boundary?: number) {
  return {
    plot: (bars: readonly Bar[]) => smoothed ? heikinAshi(bars, boundary) : bars,
    update(display: Signal<readonly Bar[]>, { bars, kept }: Extract<ReturnType<typeof barChanges>, { kind: "update" }>) {
      if (!bars.length) return bars;
      if (!smoothed) {
        display.set(kept);
        return bars;
      }
      const previous = display.get();
      const start = kept.length - bars.length;
      const tail = heikinAshi(bars, boundary, previous[start - 1]);
      display.set([...previous.slice(0, start), ...tail]);
      return tail;
    },
  };
}

/** The coin page's chart (KLineCharts): candles, volume and trader bubbles, live to the last trade. */
export default function KLineCoinChart({ sources, interval, memeDecimals, quoteDecimals, quoteUsd, tradeUsd = quoteUsd, marketCap = false, quoteSymbol, latestAvailable, label, traders, trade, migrationAt }: KLineCoinChartProps) {
  const { phone, showPrint } = useChartReadout();
  const smoothed = useContext(ChartStyle) === "heikin-ashi";
  const boundary = migrationAt === undefined ? undefined : candleBucketStart(interval, migrationAt);
  const display = useMemo(() => candleDisplay(smoothed, boundary), [smoothed, boundary]);
  const applied = useRef(display);
  const onInspect = useContext(ChartTouchInspection);
  const inspect = useEffectEvent(() => onInspect?.());
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<Chart | null>(null);
  const shown = useRef<readonly Bar[]>([]);
  const original = useRef<OriginalBars>({ basis: "", bars: [] });
  const push = useRef<((bar: KLineData) => void) | null>(null);
  const glide = useRef<CandleGlide | null>(null);
  const [pointer] = useState(drawingPointer);
  const arriving = useCallback(() => glide.current?.arriving() ?? null, []);
  const [view] = useState(() => ({
    hovered: signal<number | null>(null),
    print: signal<PrintAnchor | null>(null),
    /** Where the line names in the chip's rows start; null when there are none. */
    printEnd: signal<number | null>(null),
    /** Px in a rem, which the chip's CSS is written in. */
    rem: signal(16),
    away: signal<number | null>(null),
    /** The chart and readout share the plotted series. Trades and price marks use the original bars. */
    display: signal<readonly Bar[]>([]),
    /** Where Live's newest candle ends: its right side and the price now. */
    head: signal<FloatAnchor | null>(null),
    priceRange: signal<ManualPriceAxis | null>(null),
    /** Where a price alert was last put by a tap: the axis holds it, also past the candles. */
    alertReach: signal<number | null>(null),
    /** The decimals the axis writes its market caps with: the readout's caps have as many. */
    capPlaces: signal(1),
  }));
  const [scheme, setScheme] = useState(0);
  const theme = `${usePageTheme()} ${scheme}`;
  const mobile = useMobileChartLayout();
  const figures = usePhoneFigures(phone);
  const coinTrades = useContext(ChartPeopleTrades);
  const circulating = useCirculating();
  const coins = marketCap ? circulating : 1;
  const { bars, priceNow, rateAt, raw, revalue } = useLiveBars(sources, interval, { memeDecimals, quoteDecimals, quoteUsd, coins }, trade, tradeUsd);
  const { people, signals, hidden: hiddenPeople, unsized, sinceMs, held, hasMarkers } = useBarPeople(traders, bars, interval, coinTrades, quoteDecimals, tradeUsd);
  const units = useMarkerUnits({ quoteSymbol, quoteDecimals, memeDecimals, tradeUsd, circulating });
  const minTrade = useContext(MinTrade);
  const dollar = Boolean(quoteUsd);
  const basis = JSON.stringify([quoteSymbol, dollar, marketCap, coins]);
  const seconds = PERIODS[interval].type === "second";
  const scale = usePriceScale();
  const { precision, axisName } = chartScale(bars, marketCap, dollar, seconds, scale);
  const floorVolume = useFloorVolume(mobile);
  const layout = paneLayout(floorVolume, mobile);
  const indicators = useContext(ChartIndicators);
  const indicatorSettings = useContext(ChartIndicatorSettings);
  const vwapFrom = useVwapFrom(interval);
  // Each indicator pane adds its height under the price, so turning one on grows the plot and leaves the candles their
  // height. Full screen fills a fixed box instead (`.fullChart`), where the panes take their share of it.
  const plotHeight = plotHeightFor(floorVolume, mobile) + indicatorRoom(indicators);
  // Match the loading block at every root font size. Touch plots use a pixel base, desktop uses rem.
  const plotBase = mobile ? `${plotHeight}px` : `${plotHeight / 16}rem`;
  const [stepping, setStepping] = useState(false);
  // The price pane as drawn: a short phone or a tall window resizes the plot (`--kline-grow`), and the pane takes the change.
  const [pricePane, setPricePane] = useState<number | null>(null);
  // The price axis as drawn (64 px for market cap, else as wide as its labels): the legend stops short of it. And the
  // foot the legend stands on: the price pane's, or its own volume pane's, above any indicator pane under them.
  const [priceAxis, setPriceAxis] = useState<number | null>(null);
  const [legendFoot, setLegendFoot] = useState<number | null>(null);
  const priceHeight = pricePane ?? layout.price;
  // Arrow keys step the readout through the bars, Home and End jump to either end; a screen reader hears each one.
  const step = (event: React.KeyboardEvent) => {
    const plotted = view.display.get();
    // Modified arrows stay the browser's (Back) and the library's (Shift scrolls).
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const move = ({ ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity } as Record<string, number>)[event.key];
    if (move === undefined || plotted.length === 0) return;
    event.preventDefault();
    setStepping(true);
    const at = view.hovered.get();
    const found = at === null ? -1 : plotted.findIndex((bar) => bar.timestamp === at);
    // With no bar read yet, the first arrow reads the newest one.
    const next = found < 0 ? (Number.isFinite(move) ? plotted.length - 1 : move) : found + move;
    view.hovered.set(plotted[Math.min(plotted.length - 1, Math.max(0, next))]!.timestamp);
  };

  // The price now, where the current-price line and tag sit. The newest candle can be days old and close elsewhere.
  const tagAt = latestAvailable ? priceNow : null;
  const tag = useRef(tagAt);
  // High and low marks only where they say something: not on one flat price, not under the current-price tag.
  // They mark the bars in view, where the axis draws them, so they are read from the chart once it lays out.
  const automatic = useContext(AutomaticChartRange);
  const older = useContext(ChartOlder);
  const focused = useRef(false);
  const opens = useRef<OpeningView>("readable");
  const lane = useRef(0);
  const live = interval === "1s";
  useLayoutEffect(() => {
    opens.current = automatic && !live ? "recent" : "readable";
    lane.current = live ? LIVE_LANE[phone ? "phone" : "desktop"] : 0;
  }, [automatic, live, phone, interval]);
  const [marks, setMarks] = useState({ high: false, low: false, outsideHigh: null as number | null });
  // The key names change with each new high: what keeps clear of them reads them here rather than being rebuilt.
  const keyNamesRef = useRef<readonly KeyName[]>([]);
  const readMarks = useEffectEvent(() => {
    const current = chart.current;
    if (!current) return;
    const { realFrom, realTo } = current.getVisibleRange();
    askOlder(current, older, realFrom);
    // The library's own high and low are over [realFrom, realTo): the same bars.
    const visible = current.getDataList().slice(Math.max(0, realFrom), realTo).map((bar) => ({ ...bar, volume: bar.volume ?? 0 }));
    const y = (value: number) => (current.convertToPixel({ value }, { paneId: "candle_pane" }) as Partial<{ y: number }>).y ?? null;
    // Adding the volume pane can shrink the price axis after the host's
    // resize callback. Measure the settled axis before reserving readout space.
    const { height, width: axisWidth } = current.getSize("candle_pane", "yAxis") ?? {};
    if (showPrint) {
      const anchor = lastPrint(current, visible);
      view.print.set(anchor);
      const rem = rootFontSize();
      view.rem.set(rem);
      view.printEnd.set(printLimit(current, anchor, keyNamesRef.current, y, rem));
    }
    const head = live ? candleHead(current, tag.current) : null;
    if (!sameHead(head, view.head.get())) view.head.set(head);
    if (height && height !== pricePane) setPricePane(height);
    if (axisWidth && axisWidth !== priceAxis) setPriceAxis(axisWidth);
    // A unit switch can preserve the time window without running fit again.
    const width = host.current?.clientWidth;
    if (!opening.current && axisWidth && width) opening.current = { width, scale: Math.max(48, axisWidth) };
    const foot = height && (layout.pane ? height + 1 + (current.getSize(VOLUME_PANE, "main")?.height ?? layout.pane) : height);
    if (foot && foot !== legendFoot) setLegendFoot(foot);
    const next = priceMarks(visible, tag.current, y, height ?? 0, false, figures);
    const outsideHigh = focused.current ? hiddenPeak(current.getDataList(), visible, y, height ?? 0) : null;
    setMarks(shown => shown.high === next.high && shown.low === next.low && shown.outsideHigh === outsideHigh ? shown : { ...next, outsideHigh });
  });
  // The library lays out in microtasks after a change; the next frame is after all of them.
  const marksFrame = useRef(0);
  const readMarksAfterLayout = useEffectEvent(() => {
    cancelAnimationFrame(marksFrame.current);
    marksFrame.current = requestAnimationFrame(() => readMarks());
  });
  // Whether the viewer zoomed or scrolled since the bars were last fitted to the range.
  const moved = useRef(false);
  const fitted = useRef(false);
  const more = useRef(false);
  // Once older candles were on their way, the ones drawn keep their place and width, however few came.
  useLayoutEffect(() => () => { more.current = false; }, [interval]);
  useLayoutEffect(() => { if (older) more.current = true; }, [older, interval]);
  const manual = useRef(false);
  /** The sources in the bars drawn: a coin's curve can answer before its pool, or after it. */
  const drawnFrom = useRef("");
  const from = sources.map(({ source }) => source).join(" ");
  // The axis as last built: its ticks, which of them the tags cover, and how to build it again.
  const axis = useRef<{ axisName: string; interval: CandleInterval; ticks: readonly Readonly<{ coord: number; value: number | string }>[]; height: number; place?: (price: number) => number; covered: string; range: Pick<AxisRange, "from" | "to"> | null; base: number; places: number; build: () => void } | null>(null);
  // A manual price range changes the width of the tick labels. Reset and zoom out use the original gutter.
  const opening = useRef<{ width: number; scale: number } | null>(null);
  const fit = useCallback((current: Chart, showActivity = true) => {
    manual.current = false;
    const width = host.current?.clientWidth;
    if (!width || !current.getDataList().length) return;
    const desktop = desktopChartInput();
    const axisWidth = () => current.getSize("candle_pane", "yAxis")?.width;
    const place = () => {
      if (!desktop || opening.current?.width !== width) opening.current = { width, scale: Math.max(48, axisWidth() || 72) };
      focused.current = fitBars(current, opening.current, showActivity, desktop ? opens.current : "readable", tag.current, { lane: lane.current, more: more.current });
      moved.current = false;
    };
    const before = axisWidth();
    place();
    // Candles this tab already held are fitted before the axis has measured its labels, and the axis then covers the oldest ones.
    if (desktop) queueMicrotask(() => {
      if (chart.current !== current || moved.current || axisWidth() === before) return;
      if (!before) opening.current = null;
      place();
    });
  }, []);
  // Asked for by hand, the whole range comes back, not the close-up the page opened on.
  function showWholeRange() {
    if (interval !== "1s") opens.current = "whole";
    returnToLatest(true);
  }
  const reset = useEffectEvent(() => showWholeRange());
  const resetControl = useContext(ChartReset);
  useImperativeHandle(resetControl, () => () => showWholeRange());
  useImperativeHandle(useContext(ChartPicture), () => () => host.current && chart.current ? chart.current.getConvertPictureUrl(true, "png", groundOf(host.current)) : null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    registerStudies();
    registerDrawings();
    registerAlerts();
    registerPriceAxes();
    const created = init(element, { decimalFold: { threshold: 4, format: foldZeros }, styles: themeStyles(palette(element)), ...(desktopChartInput() && { layout: { barSpaceLimit: { min: MIN_BAR_SPACE } } }) });
    if (!created) return;
    const container = created.getDom();
    if (container) {
      // The plot itself is the one tab stop; the library's own container (tabIndex 1) stays out of the order.
      container.tabIndex = -1;
      // A vertical swipe on the chart scrolls the page: the browser may pan up and down, and the scroll chains out of the library's box.
      container.style.touchAction = "pan-y";
      container.style.overscrollBehavior = "auto";
    }
    created.setFormatter({ formatDate: ({ timestamp, template }) => {
      const seconds = created.getPeriod()?.type === "second" && template.endsWith("HH:mm");
      return chartDate(timestamp, seconds ? `${template}:ss` : template, created.getTimezone());
    } });
    created.overrideXAxis({ createTicks: ({ bounding, defaultTicks }) => ticksInside(defaultTicks, bounding.width) });
    chart.current = created;
    glide.current = candleGlide(bar => push.current?.({ ...bar }), () => readMarksAfterLayout(), () => behindModal(element));
    created.setDataLoader({
      getBars: ({ callback }) => {
        callback([...view.display.get()], false);
        if (shown.current.length > 0) element.dataset.timingState = "settled";
      },
      subscribeBar: ({ callback }) => { push.current = callback; },
      unsubscribeBar: () => { push.current = null; },
    });
    const setPriceRange = (range: AxisRange | null) => {
      view.priceRange.set(range && { range, axisWidth: created.getSize("candle_pane", "yAxis")?.width ?? 0 });
      axis.current?.build();
    };
    const byHand = () => {
      manual.current = true;
      moved.current = true;
      inspect();
    };
    let hoverX: number | undefined;
    const minSpacing = () => {
      const count = created.getDataList().length;
      if (!count || !opening.current) return MIN_BAR_SPACE;
      const { scale } = opening.current;
      const width = element.clientWidth;
      const { space, offset } = chartBarFit(width, scale, count);
      // A sparse chart already fits at its chosen spacing. Dense charts can zoom out to the full history.
      // The axis can be wider than at the opening, which leaves the whole range on thinner candles than this fit.
      return Math.max(MIN_BAR_SPACE, Math.min(space, (width - scale - 2 * offset) / count, created.getBarSpace().bar));
    };
    const unbindMouse = !desktopChartInput() ? undefined : bindKLineMouse(created, element, {
      drawing: pointer,
      currentPrice: () => tag.current,
      minSpacing,
      price: setPriceRange,
      reset: () => reset(),
      navigated: byHand,
      // onZoom records the new spacing. Leave live following or an existing historical anchor intact.
      zoomedAtRight: () => inspect(),
    });
    const unbindTouch = bindChartTouch(created, element, {
      drawing: pointer,
      ...(unbindMouse && { minSpacing }),
      onInspect: () => inspect(),
      onCrosshair: (x) => {
        hoverX = x;
        view.hovered.set(x === undefined ? null : barAt(created, x));
      },
      onPriceRange: setPriceRange,
    });
    // Scrolled back by more than a bar: offer the way back to the newest one.
    // Away from the newest bar, the price axis's width places Latest just inside the plot.
    created.subscribeAction("onVisibleRangeChange", (data) => {
      // A wheel or reset can move the bar under a stationary pointer without a crosshair event.
      if (unbindMouse && hoverX !== undefined && stepped.current() === null) view.hovered.set(barAt(created, hoverX));
      view.away.set(!newestInView(created, data as VisibleRange)
        ? created.getSize("candle_pane", "yAxis")?.width ?? 0
        : null);
      // The axis follows the bars in view: read the marks after it lays out.
      readMarksAfterLayout();
    });
    const unsubscribePriceRange = view.priceRange.subscribe(() => readMarksAfterLayout());
    // A sub-bar pan can move the chip without changing the set of visible bars.
    const movedBars = () => { moved.current = true; readMarksAfterLayout(); };
    created.subscribeAction("onZoom", movedBars);
    created.subscribeAction("onScroll", movedBars);
    const retheme = () => setScheme((count) => count + 1);
    const system = matchMedia("(prefers-color-scheme: dark)");
    system.addEventListener("change", retheme);
    // A new width (a rotated phone, a resized window) fits the bars to it again, as a new range does, unless the viewer zoomed or scrolled.
    let width = element.clientWidth;
    let fullScreen = !!element.closest("dialog[open]");
    const resize = new ResizeObserver(() => {
      created.resize();
      const widened = element.clientWidth !== width;
      width = element.clientWidth;
      // Entering or leaving full screen fits the candles to the new width even after a zoom: the old spacing would fill half of it.
      const moving = fullScreen !== !!element.closest("dialog[open]");
      fullScreen = !!element.closest("dialog[open]");
      // The library lays out in a microtask; read the pane after it.
      queueMicrotask(() => {
        readMarksAfterLayout();
        if (widened && (moving || !moved.current) && chart.current === created) fit(created);
      });
    });
    resize.observe(element);
    return () => {
      system.removeEventListener("change", retheme);
      unbindMouse?.();
      unbindTouch();
      resize.disconnect();
      unsubscribePriceRange();
      cancelAnimationFrame(marksFrame.current);
      glide.current?.stop();
      glide.current = null;
      fitted.current = false;
      chart.current = null;
      push.current = null;
      element.dataset.timingState = "pending";
      dispose(element);
    };
  }, [view, fit, pointer]);

  // Before the bars: the axis they ask for holds this price.
  useLayoutEffect(() => { tag.current = tagAt; }, [tagAt]);
  // Commit an open-candle update before paint, in the same frame as the price readout.
  // Changes to older candles still restore the inspected timestamp below.
  useLayoutEffect(() => {
    const current = chart.current;
    if (!current) return;
    const period = PERIODS[interval];
    const symbolChanged = current.getSymbol()?.pricePrecision !== precision;
    const periodChanged = current.getPeriod()?.type !== period.type || current.getPeriod()?.span !== period.span;
    const inspecting = interval === "1s" && !periodChanged && drawnFrom.current === from
      && readsPast(current, moved.current, view.hovered.get(), bars);
    const resetSeries = symbolChanged || periodChanged;
    const stored = chartHistory(original.current, basis, raw, applied.current !== display);
    applied.current = display;
    const changes = resetSeries ? null : barChanges(stored.comparable(shown.current, drawnFrom.current, from), bars, inspecting);
    const joined = from.length > drawnFrom.current.length;
    drawnFrom.current = from;
    if (changes?.kind === "update" && push.current) {
      const resumed = !moved.current && !view.priceRange.get() && view.away.get() !== null
        && changes.bars.some((bar) => bar.volume > 0);
      const before = view.display.get().at(-1);
      // The library follows new bars while the newest bar is visible, even after a manual drag.
      const hold = manual.current && changes.kept.length > shown.current.length;
      const { anchor, anchorX } = visibleAnchor(current, hold);
      shown.current = changes.kept;
      original.current = stored.keep(changes.kept);
      drawBars(display.update(view.display, changes), before, push.current, glide.current);
      keepAnchor(current, anchor, anchorX);
      // A quote or history update can arrive before the first layout microtask.
      // Keep that first fit even when the new publication only replaces the head.
      // A source that joins, as a pool's candles after its curve's, brings a range the first fit never saw.
      if (needsInitialFit(fitted.current, joined, !!view.priceRange.get(), bars.length, moved.current)) {
        fit(current);
        fitted.current = true;
      } else if (resumed) {
        current.scrollToRealTime();
        moved.current = false;
      }
      return;
    }
    glide.current?.stop();
    const preserve = moved.current && !periodChanged;
    const restoreFit = fitted.current && !periodChanged && sameHistoricalWindow(interval, shown.current, bars);
    fitted.current = false;
    const { anchor, anchorX } = correctionAnchor(current, preserve, restoreFit, manual.current, bars);
    const spacing = current.getBarSpace().bar;
    const history = correctedHistory(stored.previous(shown.current, inspecting, revalue), bars, inspecting);
    shown.current = history;
    original.current = stored.keep(history);
    view.display.set(display.plot(history));
    if (symbolChanged) current.setSymbol({ ticker: "coin", pricePrecision: precision, volumePrecision: 2 });
    if (periodChanged) {
      // The zone goes with the period (set here on the first load too): see `chartZone`.
      current.setTimezone(chartZone(interval));
      current.setPeriod(period);
    }
    if (changes !== null) current.resetData();
    // Restore after the data loader and new axis labels have laid out. A correction
    // must not move the timestamp the viewer was inspecting or change their zoom.
    let active = true;
    queueMicrotask(() => {
      if (!active || chart.current !== current) return;
      if (anchor) {
        current.setBarSpace(spacing);
        current.scrollToTimestamp(anchor.timestamp);
        // Scrolling queues the price-axis width measurement; compensate only after it.
        queueMicrotask(() => {
          if (!active || chart.current !== current) return;
          keepAnchor(current, anchor, anchorX);
          moved.current = preserve;
        });
      } else {
        fit(current);
      }
      fitted.current = bars.length > 0;
      moved.current = preserve;
    });
    return () => { active = false; };
  }, [bars, from, precision, interval, view, fit, basis, raw, revalue, display]);

  const asked = older?.tries;
  useEffect(() => { readMarksAfterLayout(); }, [tagAt, bars, priceHeight, asked]);
  // Suspense can dispose and recreate the canvas without restarting passive effects.
  // Attach its axes, indicators and overlays in the same layout phase as init.
  useLayoutEffect(() => {
    // Auto width measures the raw number, not the formatted tag. Reserve space for "$888.88".
    chart.current?.setStyles({ yAxis: { size: marketCap ? 64 : "auto" }, candle: { priceMark: { high: { show: marks.high }, low: { show: marks.low } } } });
  }, [marks.high, marks.low, theme, marketCap]);
  useLayoutEffect(() => {
    // The library has no setting for the words of its high and low marks, only this one format for every figure it writes.
    chart.current?.setDecimalFold({ format: marketCap ? capFigure : foldZeros });
  }, [marketCap]);

  useChartVolume(chart, host, layout, theme);
  const joinsCandles = useCandleStyle(chart, host, bars.length, layout, theme);
  // Arrow keys step the readout without moving the library's crosshair, so the pane legends read the stepped bar from here.
  const stepped = useRef<() => number | null>(() => null);
  useLayoutEffect(() => {
    stepped.current = () => stepping ? view.hovered.get() : null;
  }, [stepping, view]);
  useChartIndicators(chart, host, indicators, { theme, precision, stepped, vwapFrom, settings: indicatorSettings });
  const drawingNote = useChartDrawings({
    chart, pointer, rateAt, theme, touch: mobile, paint: () => drawingPaint(host.current),
    scale: drawingScale(units, dollar, coins),
  });
  // An indicator pane can take the price pane's height without the plot resizing (a capped plot): measure it again.
  useEffect(() => { readMarksAfterLayout(); }, [indicators]);
  useEffect(() => {
    if (!stepping || indicators.length === 0) return;
    // The first step landed before this subscribed: redraw once for it, then on every step.
    chart.current?.resize();
    const unsubscribe = view.hovered.subscribe(() => chart.current?.resize());
    // Leaving the keyboard hands the legends back to the crosshair.
    return () => { unsubscribe(); chart.current?.resize(); };
  }, [stepping, indicators, view]);

  const { floor, under, top, bubbleInset, traderRoom } = chartSpacing({
    phone, figures, touch: mobile, volumePane: Boolean(layout.pane), priceHeight, showPrint,
  });
  const coveredTicks = useEffectEvent((ticks: Parameters<typeof ticksUnderTags>[0], height: number, place?: (price: number) => number) =>
    ticksUnderTags(ticks, tag.current, keyNamesRef.current.map(({ value }) => value), height, place));
  const axisGap = useEffectEvent(() => {
    // Manual bounds already include the margins from the axis the gesture began on.
    if (view.priceRange.get()) return { top: 0, bottom: 0 };
    // Buys sit under their candle and sells over it: room for a marker at both ends.
    return paneGaps(top + traderRoom, under, priceHeight);
  });
  useLayoutEffect(() => {
    const current = chart.current;
    if (!current) return;
    const sameUnit = axis.current !== null && axisUnit(axis.current.axisName) === axisUnit(axisName);
    if (!sameUnit) opening.current = null;
    // A resumed chart keeps manual bounds, and so does a new scale. Changing units or period needs fresh margins.
    if (!sameUnit || axis.current?.interval !== interval) view.priceRange.set(null);
    const built: NonNullable<typeof axis.current> = { axisName, interval, ticks: [], height: 0, covered: "", range: null, base: 0, places: 0, build: () => {} };
    built.build = () => current.overrideYAxis({
      paneId: "candle_pane",
      name: axisName,
      gap: axisGap(),
      ...scale === "percent" && percentReader(built),
      createRange: ({ defaultRange }) => {
        const now = newestInView(current) ? tag.current : null;
        // A candle on its way counts as it will stand, so the range moves once with a trade and not with every frame.
        const going = newestInView(current) ? arriving() : null;
        const range = view.priceRange.get()?.range ?? steadyAxisRange([now, going?.high ?? null, going?.low ?? null, view.alertReach.get()].reduce(axisWith, defaultRange), seconds ? LIVE_AXIS_SHARE : undefined);
        const { base, lowest } = pricesInView(current, scale, shown.current, [now, going?.high, going?.low]);
        const scaled = scaledRange(range, scale, base, lowest);
        // The library writes the numbers again when the prices at both ends change. The same prices from another start are other percents.
        if (base !== built.base && built.range?.from === scaled.from && built.range.to === scaled.to) queueMicrotask(() => { if (axis.current === built) built.build(); });
        built.base = base;
        built.range = scaled;
        return scaled;
      },
      createTicks: ({ defaultTicks, bounding, range }) => {
        const even = fewerTicks(defaultTicks);
        built.places = percentPlaces(even);
        const ticks = axisTicks(scale, even, range, bounding.height, built.base, value => foldZeros(unitText(axisName, value, precision)));
        built.place = scale === "log" ? logPlace(range, bounding.height) : undefined;
        const covered = coveredTicks(ticks, bounding.height, built.place);
        built.ticks = ticks;
        built.height = bounding.height;
        built.covered = covered.join();
        const texts = marketCap && scale !== "percent" ? capTickLabels(ticks.map((tick) => Number(tick.value))) : null;
        if (texts) view.capPlaces.set(Math.min(6, Math.max(1, capDecimals(texts))));
        return shownTicks(texts ? ticks.map((tick, index) => ({ ...tick, text: texts[index]! })) : ticks, covered);
      },
    });
    axis.current = built;
    built.build();
    readMarksAfterLayout();
  }, [priceHeight, floor, marketCap, axisName, scale, precision, interval, seconds, view, arriving]);
  useAxisControl(chart, axis, view.priceRange);
  useEffect(() => view.alertReach.subscribe(() => {
    const built = axis.current, reach = view.alertReach.get();
    if (!built) return;
    // An axis moved by hand gives way only to an alert it would hide.
    if (reach !== null && built.range && !onAxis(built.range, reach)) view.priceRange.set(null);
    built.build();
  }), [view]);
  useLayoutEffect(() => {
    const current = chart.current;
    if (!current) return;
    // Updating the existing axis preserves any range set by dragging it with a mouse.
    current.getYAxes({ paneId: "candle_pane" })[0]?.override({ gap: axisGap() });
    current.resize();
  }, [top, traderRoom]);
  useLayoutEffect(() => {
    readMarksAfterLayout();
  }, [top, traderRoom]);
  // The library makes the axis only when a bar changes: it is built again when the price now leaves it or moves onto another label.
  useLayoutEffect(() => {
    const built = axis.current;
    const current = chart.current;
    if (!built || !current) return;
    const follows = !view.priceRange.get() && newestInView(current);
    const left = follows && tagAt !== null && built.range !== null && !onAxis(built.range, tagAt);
    if (left || coveredTicks(built.ticks, built.height, built.place).join() !== built.covered) built.build();
  }, [tagAt, view]);
  const priceMove = usePriceTag(chart, tagAt, bars[0]?.timestamp, interval, sources.at(-1), bars.at(-1)?.open, theme);

  useLayoutEffect(() => {
    const current = chart.current;
    // Even on Live, the quote coin's dollar rate can change between traded seconds.
    if (!current || !joinsCandles) return;
    const boundary = migrationAt === undefined ? undefined : candleBucketStart(interval, migrationAt);
    current.createIndicator({ name: BLAST_CONTINUITY, id: BLAST_CONTINUITY, paneId: "candle_pane", extendData: boundary }, true);
    return () => { current.removeIndicator({ id: BLAST_CONTINUITY }); };
  }, [interval, migrationAt, joinsCandles]);

  // The highest trade on screen. In the quote coin every bar's high is its trade's own.
  const barsHigh = useMemo(() => provenHigh(bars, opensAtTrade(sources), !dollar || preciseDollars(interval), priceNow), [bars, sources, dollar, interval, priceNow]);
  const keyNames = useKeyLevelLines(chart, bars, barsHigh, { memeDecimals, quoteDecimals, quoteUsd, coins, marketCap, dollar, precision }, theme, phone, marks.outsideHigh);
  const markerTop = tradeMarkerInset(Math.max(bubbleInset, figures), 0, priceHeight - floor, signalHitSize(mobile));
  const { levels, hidden } = useSizedLevels(minTrade.value, units);
  const [signalStore] = useState(createSignalStore);
  useLayoutEffect(() => {
    const current = chart.current;
    const element = host.current;
    if (!current || !element || !levels?.length) { signalStore.publish([]); return; }
    const extendData = { levels, interval, floor, top: markerTop, touch: mobile, held, publish: signalStore.publish, colors: palette(element), keyNames: () => keyNamesRef.current };
    current.createIndicator({ name: BLAST_LEVELS, id: BLAST_LEVELS, paneId: "candle_pane", extendData }, true);
    return () => { current.removeIndicator({ id: BLAST_LEVELS }); };
  }, [levels, interval, floor, theme, markerTop, mobile, held, signalStore]);
  useLayoutEffect(() => {
    if (keyNamesRef.current === keyNames) return;
    keyNamesRef.current = keyNames;
    // A line's value stands on the axis too: no number shows from under it.
    const built = axis.current;
    if (built && coveredTicks(built.ticks, built.height, built.place).join() !== built.covered) built.build();
    // A new getter redraws the study, if there is one, with the names now in the ref. A getter, because
    // overrideIndicator deep-merges extendData and would keep the tail of a shorter list.
    chart.current?.overrideIndicator({ name: BLAST_LEVELS, id: BLAST_LEVELS, paneId: "candle_pane", extendData: { keyNames: () => keyNamesRef.current } });
    readMarksAfterLayout();
  }, [keyNames]);
  const showGraduated = useContext(ShowGraduated);
  const graduationAt = migrationAt === undefined || !showGraduated ? undefined : bars.find((bar) => bar.timestamp === candleBucketStart(interval, migrationAt))?.timestamp;
  useLayoutEffect(() => {
    const current = chart.current;
    if (!current) return;
    current.removeOverlay({ groupId: GRADUATION_GROUP });
    if (graduationAt !== undefined) current.createOverlay({ name: BLAST_GRADUATION, groupId: GRADUATION_GROUP, lock: true, points: [{ timestamp: graduationAt }] });
  }, [graduationAt, theme]);

  useMomentMark(chart, bars, interval, theme);
  useCandleTap(host, chart, bars, interval, () => view.hovered.get());
  useGoal(chart, bars, interval, () => {
    manual.current = true;
    moved.current = true;
    onInspect?.();
  });

  function returnToLatest(start = false) {
    const current = chart.current;
    if (!current) return;
    // A repeat press chooses this interval even if the viewer never touched the plot.
    if (start) onInspect?.();
    manual.current = false;
    if (!start && !view.priceRange.get()) {
      current.scrollToRealTime(prefersReducedMotion() ? 0 : 200);
      return;
    }
    view.priceRange.set(null);
    axis.current?.build();
    current.scrollToRealTime();
    // Refit after the automatic axis has measured its labels.
    queueMicrotask(() => {
      if (chart.current !== current) return;
      fit(current, start);
    });
  }

  const note = marksNote({ hidden: hiddenPeople || hidden, unsized }, minTrade.value, marksSince(sinceMs, bars, interval));
  return (
    <MarkerUnitsContext value={units}>
    <div className={styles.chart} data-kline-chart="" {...dyn({ "--kline-base": plotBase } as CSSProperties)} data-price-move={priceMove ?? undefined}>
      <Readout plotted={view.display} latestAvailable={latestAvailable} smoothed={smoothed} hovered={view.hovered} interval={interval} precision={precision} capPlaces={view.capPlaces} marketCap={marketCap} dollar={dollar} quoteSymbol={quoteSymbol} spoken={stepping} short={figures > 0} />
      <BubbleStage>
        <ChartTradeLabels live={live} phone={phone} sources={sources} view={view} />
        {showPrint && <CandlePrint interval={interval} anchor={view.print} end={view.printEnd} rem={view.rem} hovered={view.hovered} away={view.away} />}
        <div ref={host} className={styles.plot} role="group" aria-label={`${label}. Arrow keys step through the bars.`} tabIndex={0} data-kline-plot="" data-timing-state="pending"
          onKeyDown={step} onPointerMove={() => setStepping(false)} onBlur={() => { setStepping(false); view.hovered.set(null); }} />
        {!held && <SignalLayer store={signalStore} />}
        {hasMarkers && <PeopleBubbles held={held} signalStore={signalStore} signals={signals} keyNames={keyNames} tagAt={tagAt} priceHeight={priceHeight} interval={interval} chart={chart} people={people} allVenues={coinTrades !== null} topInset={Math.max(bubbleInset, figures)} subscribePriceRange={view.priceRange.subscribe} arriving={arriving} />}
        {legendFoot !== null && <ChartLegend held={held} signals={signals} note={note} onShowAll={() => minTrade.set(0)}
          // On the price pane's floor, over the faint volume, where candles, labels and marks never go; with volume in
          // its own pane, over that pane's foot. Never over an indicator pane or the time axis, short of the price axis.
          foot={legendFoot - 4} axis={priceAxis ?? 64} />}
        {drawingNote}
        <ChartAlerts chart={chart} pointer={pointer} plot={{ ...drawingScale(units, dollar, coins), marketCap, quoteSymbol: units.quoteSymbol }} now={tagAt} anchor={bars[0]?.timestamp} reach={view.alertReach} theme={theme} touch={mobile} paint={() => alertPaint(host.current)} />
        <LatestButton away={view.away} priceRange={view.priceRange} onLatest={() => returnToLatest()} />
      </BubbleStage>
    </div>
    </MarkerUnitsContext>
  );
}

/** The price pane's layout: volume on the floor of a phone's or the coin page's plot, or in its own pane. */
function paneLayout(floorVolume: boolean, mobile: boolean) {
  if (!floorVolume) return PANE_LAYOUT.desktop;
  return mobile ? PANE_LAYOUT.phone : PANE_LAYOUT.floor;
}

/** Place the last price and its direction together so a new trade updates them in the same frame. */
function usePriceTag(chart: RefObject<Chart | null>, tagAt: number | null, anchor: number | undefined, interval: CandleInterval, latest: DrawnSeries | undefined, open: number | undefined, theme: string) {
  const priceMove = interval === "1s" && tagAt !== null ? livePriceMove(latest?.page.liveTrades) : undefined;
  useLayoutEffect(() => {
    const current = chart.current;
    if (!current) return;
    current.removeOverlay({ id: BLAST_PRICE_NOW });
    // Under the key levels, whose names keep clear of the tag.
    if (tagAt !== null && anchor !== undefined) current.createOverlay({ name: BLAST_PRICE_NOW, id: BLAST_PRICE_NOW, extendData: { move: priceMove, open }, zLevel: -1, lock: true, points: [{ timestamp: anchor, value: tagAt }] });
  }, [chart, tagAt, anchor, open, theme, priceMove]);
  return priceMove;
}

/** What a mark's card needs to print a trade, the quote coin's type for its logo included. */
function useMarkerUnits({ quoteSymbol, quoteDecimals, memeDecimals, tradeUsd = null, circulating }: Omit<MarkerUnits, "quoteType" | "tradeUsd"> & Readonly<{ tradeUsd?: string | null }>) {
  const quoteType = useContext(QuoteCoinType);
  return useMemo<MarkerUnits>(() => ({ quoteSymbol, quoteType, quoteDecimals, memeDecimals, tradeUsd, circulating }), [quoteSymbol, quoteType, quoteDecimals, memeDecimals, tradeUsd, circulating]);
}

/** Trader-group marks with the wallet the tape names for the same fill, less those under the size filter. */
function useSizedLevels(minTrade: MinTradeSize, units: MarkerUnits) {
  const activity = useWalletTrades();
  const shared = useContext(ChartLevels);
  const sized = useMemo(() => shared ? sizedLevels(attachTraders(shared, activity), minTrade, units) : null, [shared, activity, minTrade, units]);
  return { levels: sized?.levels ?? null, hidden: sized?.hidden ?? false };
}

/**
 * When the wallet marks begin, as the chart's own axis writes it: the time on the newest bar's day, else the date.
 * Null when they cover every candle.
 */
function marksSince(sinceMs: number | null, bars: readonly Bar[], interval: CandleInterval): string | null {
  const first = bars[0], last = bars.at(-1);
  if (sinceMs === null || !first || !last || candleBucketStart(interval, sinceMs) <= first.timestamp) return null;
  const zone = chartZone(interval);
  const day = (ms: number) => chartDate(ms, "YYYY-MM-DD", zone);
  if (day(sinceMs) === day(last.timestamp)) return chartDate(sinceMs, PERIODS[interval].type === "second" ? "HH:mm:ss" : "HH:mm", zone);
  const sameYear = chartDate(sinceMs, "YYYY", zone) === chartDate(last.timestamp, "YYYY", zone);
  return sameYear ? chartDate(sinceMs, "MM-DD", zone) : day(sinceMs);
}

/** The plot's unit: `quoteUsd` is null in the quote coin; `coins` is 1 for a price, the coins in circulation for a market cap. */
type PlotUnits = Readonly<{ memeDecimals: number | null; quoteDecimals: number | null; quoteUsd: string | null; coins: number | null }>;
type LevelScale = PlotUnits & Readonly<{ marketCap: boolean; dollar: boolean; precision: number }>;

type LevelLine = Readonly<{ value: number; text: Readonly<{ label: string; value: string }> }>;

/** The key levels on the plot's scale, each with its name and its value in words. */
function linesOf(levels: readonly KeyLevel[], barsHigh: number, outsideHigh: number | null, { memeDecimals, quoteDecimals, quoteUsd, coins, marketCap, dollar, precision }: LevelScale): LevelLine[] {
  const scale = poolPrices(memeDecimals, quoteDecimals, quoteUsd);
  const format = (value: number) => marketCap ? marketCapLabel(value) : foldZeros(`${dollar ? "$" : ""}${value.toFixed(precision)}`);
  const lines = memeDecimals === null ? [] : levels.flatMap(({ id, price, usd, note, label: own = KEY_LEVEL_LABELS[id] }) => {
    let value = usd && scale.usd && coins ? usd * 10 ** memeDecimals * coins : Number(scale.price(price));
    // A daily read can be minutes behind the candles on screen; a higher candle since is the new high.
    if (id === "ath") value = Math.max(value, barsHigh);
    const label = note ? `${own} · ${note}` : own;
    return Number.isFinite(value) && value > 0 ? [{ value, text: { label, value: format(value) } }] : [];
  });
  if (outsideHigh && (memeDecimals === null || !levels.some(level => level.id === "ath"))) {
    lines.push({ value: outsideHigh, text: { label: KEY_LEVEL_LABELS.ath, value: format(outsideHigh) } });
  }
  return lines;
}

/** ATH, graduation and the other key levels as labelled lines across the plot; returns their names for the trade labels to avoid. */
function useKeyLevelLines(chart: RefObject<Chart | null>, bars: readonly Bar[], barsHigh: number, scale: LevelScale, theme: string, phone: boolean, outsideHigh: number | null) {
  const levels = useContext(KeyLevels);
  const named = useContext(NameChartHigh);
  // A phone's plot has room for the name alone: with its note, the graduation chip was half as wide as the candles.
  const keyLevels = phone ? levels.map(level => ({ ...level, note: undefined })) : levels;
  const anchor = bars[0]?.timestamp;
  // As text: a trade or a tick of the quote coin that moves no line leaves it the same, so nothing is drawn again.
  const said = JSON.stringify(anchor === undefined ? [] : linesOf(keyLevels, barsHigh, named ? outsideHigh : null, scale));
  const levelLines = useMemo(() => JSON.parse(said) as readonly LevelLine[], [said]);
  useLayoutEffect(() => {
    const current = chart.current;
    if (!current) return;
    current.removeOverlay({ groupId: KEY_LEVEL_GROUP });
    if (anchor === undefined) return;
    const values = levelLines.map(line => line.value);
    levelLines.forEach(({ value, text }, index) => {
      current.createOverlay({ name: BLAST_KEY_LEVEL, groupId: KEY_LEVEL_GROUP, lock: true, extendData: { ...text, index, levels: values }, points: [{ timestamp: anchor, value }] });
    });
  }, [chart, levelLines, anchor, theme]);
  return useMemo(() => levelLines.map(({ value, text }) => ({ value, label: text.label, text: text.value })), [levelLines]);
}

function SignalLayer({ store }: Readonly<{ store: SignalStore }>) {
  const inspect = useContext(ChartTouchInspection);
  const marks = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const place = useContext(LevelControls)?.place;
  const hidesOwn = useHidesOwn();
  const said = marks.map((mark) => ({ ...mark, fills: mark.fills.map((fill) => ({ ...fill, hidden: hidesOwn(fill.trader ?? null) })) }));
  return marks.length ? <TraderSignals marks={said} Count={TradeCount} onInspect={inspect ?? undefined} wallet={traderWallet} place={place} /> : null;
}

/**
 * The Indicators menu's choices, as KLineCharts built-ins: averages and bands over the candles, MACD and RSI in their own
 * panes. A pane names itself and its values at its top left; lines over the price stay unlabelled so the readout keeps
 * its corner. The bands are blue around an amber average, and VWAP a thicker blue line, as other trading charts draw them;
 * the averages keep to ink, muted and violet, so all of them can be on together.
 */
/** The heights a reader dragged the panes to. New colours draw the panes again, and must not put them back. */
type DrawnPanes<T> = Readonly<{ of: T; heights: Readonly<Record<string, number>> }> | null;

const paneHeights = (chart: Chart, ids: readonly string[]) => Object.fromEntries(ids.flatMap((id) => {
  const height = chart.getSize(id, "main")?.height;
  return height ? [[id, height]] : [];
}));

/** Draws the price in the viewer's style; call it after the volume, whose theme styles put the candles back. Says whether the candles still need joining, which a line does itself. */
function useCandleStyle(chart: RefObject<Chart | null>, host: RefObject<HTMLDivElement | null>, count: number, layout: unknown, theme: string): boolean {
  const picked = useContext(ChartStyle);
  const isLine = picked === "line" || picked === "area";
  // One candle makes no line, so a coin's first shows as itself.
  const style = isLine && count < 2 ? "candles" : picked;
  useLayoutEffect(() => {
    if (host.current) chart.current?.setStyles({ candle: candleStyle(style, palette(host.current)) });
  }, [chart, host, style, layout, theme]);
  return !isLine && picked !== "heikin-ashi";
}

const indicatorLine = (color: string, size = 1) => ({ color, size, smooth: false, style: "solid" as const, dashedValue: [4, 3] });

const indicatorLines = (colors: Palette): Record<ChartIndicatorId, ReturnType<typeof indicatorLine>[]> => ({
  MA: [indicatorLine(colors.ink2), indicatorLine(colors.muted)],
  EMA: [indicatorLine(colors.violet), indicatorLine(faded(colors.violet, .6))],
  BOLL: [indicatorLine(colors.info), indicatorLine(colors.warn), indicatorLine(colors.info)],
  MACD: [indicatorLine(colors.ink2), indicatorLine(colors.info)],
  RSI: [indicatorLine(colors.info)],
  BLAST_VWAP: [indicatorLine(colors.info, 2)],
});

const calcParams = (id: ChartIndicatorId, settings: IndicatorSettings, vwapFrom: number): number[] => id === "BLAST_VWAP" ? [vwapFrom] : [...indicatorParamsOf(id, settings)];

type IndicatorScale = Readonly<{ theme: string; precision: number; stepped: RefObject<() => number | null>; vwapFrom: number; settings: IndicatorSettings }>;

function useChartIndicators(chart: RefObject<Chart | null>, host: RefObject<HTMLDivElement | null>, on: readonly ChartIndicatorId[], { theme, precision, stepped, vwapFrom, settings }: IndicatorScale) {
  const drawn = useRef<DrawnPanes<typeof on>>(null);
  useLayoutEffect(() => {
    const current = chart.current;
    const element = host.current;
    if (!current || !element || on.length === 0) return;
    const colors = palette(element);
    const lines = indicatorLines(colors);
    const ids: string[] = [];
    const paneIds: string[] = [];
    const kept = drawn.current?.of === on ? drawn.current.heights : {};
    for (const item of CHART_INDICATORS) {
      if (!on.includes(item.id)) continue;
      const pane = item.kind === "pane";
      const id = `blast-${item.id}`;
      ids.push(id);
      // MACD is in the price's unit, so it takes the price's digits (a coin under a cent would otherwise read 0); RSI is 0–100.
      const digits = item.id === "MACD" ? precision : 2;
      current.createIndicator({
        name: item.id, id, paneId: pane ? `pane_${item.id}` : "candle_pane", calcParams: calcParams(item.id, settings, vwapFrom), ...(pane ? { precision: digits } : {}),
        styles: { lines: lines[item.id], bars: [{ upColor: faded(colors.up, .5), downColor: faded(colors.down, .5), noChangeColor: faded(colors.muted, .5) }] },
        createTooltipDataSource: pane ? paneLegend(item, { params: indicatorParamsOf(item.id, settings), colors: lines[item.id].map(({ color }) => color), muted: colors.muted, digits, stepped }) : emptyLegend,
      }, !pane);
      if (!pane) continue;
      const paneId = `pane_${item.id}`;
      paneIds.push(paneId);
      current.setPaneOptions({ id: paneId, height: kept[paneId] ?? INDICATOR_PANE, minHeight: Math.round(INDICATOR_PANE * .7) });
    }
    current.resize();
    return () => {
      drawn.current = { of: on, heights: paneHeights(current, paneIds) };
      for (const id of ids) current.removeIndicator({ id });
      current.resize();
    };
  }, [chart, host, on, theme, precision, stepped, vwapFrom, settings]);
}

const emptyLegend = () => ({ name: "", calcParamsText: "", features: [], legends: [] });

/** The figures each pane's legend names, in the line colours' order: key in the library's result, then its label. */
const PANE_FIGURES: Partial<Record<ChartIndicatorId, readonly (readonly [string, string])[]>> = {
  MACD: [["dif", "DIF"], ["dea", "DEA"], ["macd", "Hist"]],
  RSI: [["rsi1", ""]],
};

/**
 * A pane's legend: its name and settings ("RSI 14"), then each figure's value on the hovered bar or, at rest, the latest.
 * Too few candles for a value says so, rather than leaving an empty pane that looks broken.
 */
function paneLegend(item: (typeof CHART_INDICATORS)[number], { params, colors, muted, digits, stepped }: Readonly<{ params: readonly number[]; colors: readonly string[]; muted: string; digits: number; stepped: RefObject<() => number | null> }>) {
  const figures = PANE_FIGURES[item.id] ?? [];
  return ({ chart, indicator, crosshair }: IndicatorCreateTooltipDataSourceParams<unknown>) => {
    const result = indicator.result as readonly (Readonly<Record<string, unknown>> | undefined)[];
    // The library sets the crosshair's bar on hover and the latest bar at rest; a keyboard step names its own.
    const at = stepped.current();
    const bar = at === null ? crosshair.dataIndex : chart.getDataList().findIndex(({ timestamp }) => timestamp === at);
    const row = result[bar ?? -1] ?? {};
    const name = `${item.id} ${params.join(" ")}`;
    const values = figures.map(([key, label], index) => {
      const value = row[key];
      // Lines take their own colour; the histogram's bars are up or down, so its figure stays muted.
      const color = colors[index] ?? muted;
      return typeof value === "number" && Number.isFinite(value) ? { title: { text: label ? `${label} ` : "", color }, value: { text: value.toFixed(digits), color } } : null;
    });
    const legends = values.every(value => value === null) ? [{ title: { text: "", color: muted }, value: { text: "Not enough candles yet", color: muted } }] : values.filter(value => value !== null);
    return { name, calcParamsText: "", features: [], legends };
  };
}

/** Put volume under the candles on wide charts and on the price pane's floor above the stacked ticket. */
function useChartVolume(chart: RefObject<Chart | null>, host: RefObject<HTMLDivElement | null>, layout: (typeof PANE_LAYOUT)[keyof typeof PANE_LAYOUT], theme: string) {
  const drawn = useRef<DrawnPanes<typeof layout>>(null);
  useLayoutEffect(() => {
    const current = chart.current;
    const element = host.current;
    if (!current || !element) return;
    const colors = palette(element);
    current.setStyles(themeStyles(colors));
    current.removeIndicator({ id: "VOL" });
    current.removeIndicator({ id: FLOOR_VOLUME });
    // The plot fits a short window (Chart.module.css), so the price pane may shrink below its usual height.
    current.setPaneOptions({ id: "candle_pane", minHeight: Math.min(layout.price, 160) });
    if (layout.pane) {
      current.createIndicator(volumeCreate(colors), true);
      const kept = drawn.current?.of === layout ? drawn.current.heights[VOLUME_PANE] : undefined;
      current.setPaneOptions({ id: VOLUME_PANE, height: kept ?? layout.pane, minHeight: Math.round(layout.pane * .6) });
      current.overrideYAxis({ paneId: VOLUME_PANE, gap: { top: .1, bottom: .05 } });
    } else {
      current.createIndicator(floorVolumeCreate(colors), true);
    }
    current.resize();
    return () => { drawn.current = { of: layout, heights: paneHeights(current, [VOLUME_PANE]) }; };
  }, [chart, host, layout, theme]);
}

type PrintAnchor = Readonly<{ timestamp: number; x: number; y: number }>;

/** Keep the live announcement mounted while the crosshair, an older window or a line's name owns the plot. */
function CandlePrint({ interval, anchor, end, rem, hovered, away }: Readonly<{
  interval: CandleInterval; anchor: Signal<PrintAnchor | null>; end: Signal<number | null>; rem: Signal<number>; hovered: Signal<number | null>; away: Signal<number | null>;
}>) {
  const hydrated = useHydrated();
  const point = useSignal(anchor);
  const names = useSignal(end);
  const unit = useSignal(rem);
  const reading = useSignal(hovered);
  const offset = useSignal(away);
  return <ChartLastTrade placement="candle" showAge renderMarker={(at, content, onChart) => {
    const onBar = onChart && point && at != null && candleBucketStart(interval, at) === point.timestamp ? point : null;
    const place = chipPlace(onBar, names, unit);
    const hidden = reading !== null || offset !== null || at == null || !place;
    return <div className={styles.print} hidden={hidden} data-attached={place?.attached ? "" : undefined}
      style={hydrated ? { "--print-x": place?.x, "--print-line": place && `${place.line}px` } as CSSProperties : undefined}>
      {content}
    </div>;
  }} />;
}

/** A phone keeps the last trade accessible without covering its plot with a flag. */
function ChartTradeLabels({ live, phone, sources, view }: Readonly<{
  live: boolean; phone: boolean; sources: readonly DrawnSeries[];
  view: { hovered: Signal<number | null>; away: Signal<number | null>; head: Signal<FloatAnchor | null> };
}>) {
  return <>
    {phone && <div className="sr-only"><ChartLastTrade placement="candle" showAge /></div>}
    {live
      ? <LiveFloats hovered={view.hovered} away={view.away} head={view.head} pools={sources.map(({ page }) => page.poolKey)} />
      : !phone && <Floats hovered={view.hovered} />}
  </>;
}

/** The floating trades, out of the way while a bar is being read. */
function Floats({ hovered }: Readonly<{ hovered: Signal<number | null> }>) {
  return <TradeFloats hidden={useSignal(hovered) !== null} />;
}

/** Live's buys and sells beside the candle they move, while it is in view and no bar is being read. */
function LiveFloats({ hovered, away, head, pools }: Readonly<{ hovered: Signal<number | null>; away: Signal<number | null>; head: Signal<FloatAnchor | null>; pools: readonly string[] }>) {
  const beside = useSignal(head);
  const reading = useSignal(hovered) !== null;
  const scrolled = useSignal(away) !== null;
  const place = { hidden: reading || scrolled || !beside, beside: beside ?? UNPLACED };
  const held = useContext(LandedFloats);
  return held ? <LandedRows held={held} pools={pools} {...place} /> : <TradeFloats {...place} pools={pools} />;
}
const UNPLACED: FloatAnchor = { x: 0, y: 0 };

/** Where the newest candle ends, in whole px so a layout that moves nothing draws nothing: its right side, and the price now. */
function candleHead(chart: Chart, now: number | null): FloatAnchor | null {
  const last = chart.getDataList().at(-1);
  if (!last) return null;
  const { x, y } = chart.convertToPixel({ timestamp: last.timestamp, value: now ?? last.close }, { paneId: "candle_pane" }) as { x: number; y: number };
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const height = chart.getSize("candle_pane", "main")?.height ?? Infinity;
  return { x: Math.round(x + chart.getBarSpace().bar / 2), ...floatRoom(y, height, rootFontSize()) };
}

const sameHead = (one: FloatAnchor | null, other: FloatAnchor | null) =>
  one?.x === other?.x && one?.y === other?.y && one?.above === other?.above && one?.below === other?.below;

/** The bar's timestamp under `x` px on the price pane; null past the newest bar. */
function barAt(chart: Chart, x: number): number | null {
  const [point] = [chart.convertFromPixel([{ x }], { paneId: "candle_pane" })].flat();
  return point?.dataIndex === undefined ? null : chart.getDataList()[point.dataIndex]?.timestamp ?? null;
}

/**
 * The bar under the pointer or finger, in the row kept over the candles while one is read: its time in the viewer's
 * zone, open, high, low, close, the change from the bar before, and its volume. The region stays so keyboard steps
 * are heard; with nothing inspected it is empty, and the price axis carries last, high and low.
 */
function Readout({ plotted, latestAvailable, smoothed, hovered, interval, precision, capPlaces, marketCap, dollar, quoteSymbol, spoken, short }: Readonly<{
  /** Over a phone's plot: no room for the zone, which is the phone's own. */
  short: boolean;
  plotted: Signal<readonly Bar[]>; latestAvailable: boolean; smoothed: boolean;
  hovered: Signal<number | null>; interval: CandleInterval; precision: number; marketCap: boolean; dollar: boolean; quoteSymbol: string;
  capPlaces: Signal<number>;
  /** Read out each change, while the keyboard steps through the bars. */
  spoken: boolean;
}>) {
  const at = useSignal(hovered);
  const bars = useSignal(plotted);
  const selected = at === null ? -1 : bars.findIndex(bar => bar.timestamp === at);
  const index = selected < 0 ? bars.length - 1 : selected;
  const bar = bars[index];
  const units = { precision, capPlaces: useSignal(capPlaces), marketCap, dollar, quoteSymbol };
  const candle = bar && { bar, interval, previous: bars[index - 1]?.close, inspecting: selected >= 0, latestAvailable, smoothed, short, ...units };
  return <>
    <div className={styles.readoutRegion} aria-hidden={spoken || undefined}>{candle && <CandleReadout {...candle} />}</div>
    {/* The row above already holds the newest candle, so the first arrow would change nothing there and say nothing. */}
    <div className="sr-only" aria-live="polite" aria-atomic="true" data-kline-spoken="">{spoken && candle && <CandleReadout {...candle} announced />}</div>
  </>;
}

/** A source taken off the chart takes its candles along. Only what a rolling range left behind stays. */
function stillPlotted(shown: readonly Bar[], before: string, from: string) {
  if (before === from) return shown;
  const current = new Set(from.split(" "));
  return before.split(" ").every((source) => current.has(source)) ? shown : [];
}

function CandleReadout({ bar, interval, previous, inspecting, latestAvailable, smoothed, announced, short, precision, capPlaces, marketCap, dollar, quoteSymbol }: Readonly<{
  bar: Bar; interval: CandleInterval; previous: number | undefined; inspecting: boolean; latestAvailable: boolean; smoothed: boolean;
  /** The copy a screen reader hears, not the row on the chart. */
  announced?: boolean;
  short: boolean;
  precision: number; capPlaces: number; marketCap: boolean; dollar: boolean; quoteSymbol: string;
}>) {
  const dateTime = useMemo(() => readoutDate(interval, short && !announced), [interval, short, announced]);
  const stale = !inspecting && !latestAvailable;
  return <p className={styles.readout} {...(!announced && { "data-kline-readout": inspecting ? "" : undefined, "data-latest-bar": (!inspecting && latestAvailable) || undefined, "data-last-known": stale || undefined })}>
    <ReadoutPrices bar={bar} previous={previous} precision={precision} capPlaces={capPlaces} marketCap={marketCap} dollar={dollar} />
    <span className={styles.readoutStats}>
      <ReadoutStats bar={bar} previous={previous} quoteSymbol={quoteSymbol} />
    </span>
    <span className={styles.readoutMeta}>
      {smoothed && <span data-heikin-ashi="" title="Averaged candles. The price line uses the latest trade."><span className={styles.styleName}>Heikin Ashi</span><span className={styles.styleShort}>HA</span></span>}
      <time dateTime={new Date(bar.timestamp).toISOString()}>{dateTime.format(bar.timestamp)}</time>
      {/* Last, so the time stays where it is when live data arrives. */}
      {stale && <span>Last known</span>}
    </span>
    <span className="sr-only"> {marketCap ? "Market cap" : "Prices"} in {dollar ? "USD" : quoteSymbol}.</span>
  </p>;
}

function ReadoutStats({ bar, previous, quoteSymbol }: Readonly<{ bar: Bar; previous: number | undefined; quoteSymbol: string }>) {
  if (bar.unseen) return null;
  if (!bar.volume) return <span>No trades</span>;
  const base = previous ?? bar.open;
  const change = base > 0 ? (bar.close - base) / base : 0;
  return <>
    <span data-side={direction(change)}>{readoutChange(change)}</span>
    <span><abbr title="Volume">Vol</abbr> {volumeText(bar.volume)} {quoteSymbol}</span>
  </>;
}

const direction = (delta: number) => delta > 0 ? "up" : delta < 0 ? "down" : undefined;

/** Open, high, low and close, coloured by direction. A single trade takes its direction from the preceding close. */
function ReadoutPrices({ bar, previous, precision, capPlaces, marketCap, dollar }: Readonly<{ bar: Bar; previous: number | undefined; precision: number; capPlaces: number; marketCap: boolean; dollar: boolean }>) {
  // A candle's four market caps take the axis's decimals, or more where they need them to read apart: $1.25M to $1.251M
  // is not $1.3M twice, and a candle at $1.2298K is not $1.2K beside an axis that says 1.2298K.
  // The high and low are its trades' own: an open joined to the candle before can stand past both.
  const { high, low } = tradedSpan(bar);
  const values = { O: bar.open, H: high, L: low, C: bar.close };
  const caps = capLabels(Object.values(values), capPlaces);
  // One very low candle gives the whole axis its decimals. A price needs no more than five digits of its own, which fit a phone.
  // A candle held after it left the range can be far under what the axis was made for: it keeps three digits.
  const digits = (value: number, count: number) => pricePrecision([{ ...bar, low: value }], 2, count);
  const places = (value: number) => Math.max(Math.min(precision, digits(value, 5)), digits(value, 3));
  return <span className={styles.readoutPrices} data-side={barTone(bar, previous)}>
    {(["O", "H", "L", "C"] as const).map((key, index) => {
      if (bar.unseen && key !== "C") return null;
      const value = values[key];
      return <span key={key}>
        <abbr title={{ O: "Open", H: "High", L: "Low", C: "Close" }[key]}>{key}</abbr>{" "}
        {marketCap ? <span className={styles.price}>${caps[index]}</span> : <PriceText value={value} precision={places(value)} prefix={dollar ? "$" : ""} />}
      </span>;
    })}
  </span>;
}

/** Intraday times use the viewer's zone and include seconds for sub-minute candles. Days and weeks use their UTC date. */
function readoutDate(interval: CandleInterval, short: boolean) {
  return new Intl.DateTimeFormat(undefined, dailyCandles(interval)
    ? { year: "numeric", month: "short", day: "numeric", timeZone: "UTC", timeZoneName: "short" }
    : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: PERIODS[interval].type === "second" ? "2-digit" : undefined, hourCycle: "h23", timeZoneName: short ? undefined : "short" });
}

/** The candle's move as a signed percent with a true minus; a small move keeps its direction. */
function readoutChange(change: number) {
  const text = Math.abs(change * 100).toFixed(2);
  if (!change) return "0.00%";
  const sign = change > 0 ? "+" : MINUS;
  if (text === "0.00") return change > 0 ? "<+0.01%" : `>${MINUS}0.01%`;
  return `${sign}${text}%`;
}

/** The axis fold: 0.0₄812 for 0.0000812. */
function foldZeros(value: string | number) {
  const text = String(value);
  const prefix = text.match(/^[-\u2212]?\$?/)?.[0] ?? "";
  const amount = text.slice(prefix.length);
  if (Number(amount) === 0) return prefix.includes("$") ? "$0" : "0";
  return prefix + subscriptZeros(amount);
}

function capFigure(value: string | number) {
  return longCapText(String(value)) ?? foldZeros(value);
}

/** A price with its leading zeros counted in a subscript: 0.0₄812 reads as 0.0000812. */
function PriceText({ value, precision, prefix }: Readonly<{ value: number; precision: number; prefix: string }>) {
  const { text, zeros, rest } = priceParts(value, precision);
  if (zeros === undefined) return <span className={styles.price}>{prefix}{text}</span>;
  return <span className={styles.price} role="group" aria-label={`${prefix}${text}`}>{prefix}0.0<sub>{zeros}</sub>{rest}</span>;
}

/** Return to the live bar and automatic price scale after exploring the chart. */
function LatestButton({ away, priceRange, onLatest }: Readonly<{ away: Signal<number | null>; priceRange: Signal<ManualPriceAxis | null>; onLatest: () => void }>) {
  const timeAxis = useSignal(away);
  const priceAxis = useSyncExternalStore(priceRange.subscribe, () => priceRange.get()?.axisWidth ?? null, () => null);
  const axis = priceAxis ?? timeAxis;
  if (axis === null) return null;
  return <div className={styles.latest} {...dyn({ insetInlineEnd: axis + 8 })}>
    <KitButton size="xs" onClick={onLatest} aria-label={priceAxis === null ? "Back to the newest bar" : "Reset chart view"}>
      {priceAxis === null ? "Latest" : "Reset"}
    </KitButton>
  </div>;
}

type PendingTrade = CandleTrade & Readonly<{ rate?: number }>;

/**
 * History bars with every live trade it has not seen yet folded into the open bars, and the price now: the last trade's,
 * at what the quote coin is worth now. `tradeUsd` is the quote coin's rate, which a trade keeps from when it arrived.
 */
function useLiveBars(sources: readonly DrawnSeries[], interval: CandleInterval, { memeDecimals, quoteDecimals, quoteUsd, coins }: PlotUnits, trade?: CandleTrade | null, tradeUsd?: string | null) {
  const convert = useMemo(() => barReader(memeDecimals, quoteDecimals, interval), [memeDecimals, quoteDecimals, interval]);
  const history = useMemo(() => convert(sources), [convert, sources]);
  const trades = useNewestTrades();
  // Read whether or not its line is on: a switch never changes a candle.
  const allTimeHigh = useContext(AllTimeHigh);
  const bucket = useBucketStart(interval);
  const [pending, setPending] = useState<readonly PendingTrade[]>([]);
  const [seen, setSeen] = useState(trade);
  if (trade !== seen) {
    setSeen(trade);
    if (trade) setPending((held) => {
      const again = held.find((item) => item.trade.cursor === trade.trade.cursor);
      return [...held.filter((item) => item !== again), { ...trade, rate: again ? again.rate : Number(tradeUsd) || undefined }].slice(-MAX_PENDING_TRADES);
    });
  }
  const bars = useMemo(() => {
    const displayed = (known: readonly Bar[]) => interval === "1s" ? liveBars(known) : known;
    if (memeDecimals === null) return displayed(history);
    const quote = poolPrices(memeDecimals, quoteDecimals);
    const unseen = pending.flatMap(({ poolKey, rate, trade: { timestampMs, price, memeAmount } }): FoldedTrade[] => {
      // Only Live builds its candles from trades: longer ones take the server's, which holds what it traded at.
      if (!price && interval !== "1s") return [];
      const pool = sources.find(({ page }) => page.poolKey === poolKey);
      if (!pool || (pool.observedAt != null && timestampMs <= pool.observedAt)) return [];
      if (!price) return [{ timestampMs, price: null, volume: 0 }];
      const paid = Number(quote.price(price));
      const bought = Number(shiftDecimal(memeAmount.toString(), -memeDecimals));
      return [{ timestampMs, price: paid, volume: bought * paid, bought, rate }];
    });
    return displayed(foldTrades(history, interval, unseen));
  }, [history, interval, memeDecimals, quoteDecimals, sources, pending]);
  const now = poolPrices(memeDecimals, quoteDecimals, quoteUsd).usd ? Number(quoteUsd) : null;
  const [kept, setKept] = useState<KeptClosings>(() => new Map());
  const closed = useMemo(() => now && coins ? withClosings(bars, kept, { trades, interval, quoteDecimals, now: now / coins, running: bucket }) : bars,
    [bars, kept, trades, interval, quoteDecimals, now, coins, bucket]);
  const keeps = keepClosings(kept, closed);
  if (keeps !== kept) setKept(keeps);
  const revalue = useCallback((input: readonly Bar[]) => {
    if (now === null) return input;
    return atPeaks(dollarBars(input, now, coins), interval, plotPeaks(allTimeHigh, memeDecimals, coins));
  }, [memeDecimals, now, coins, interval, allTimeHigh]);
  const plotted = useMemo(() => {
    const paid = bars.at(-1)?.close ?? null;
    return { bars: revalue(closed), priceNow: now === null ? paid : paid && paid * now };
  }, [bars, closed, now, revalue]);
  /** USD per quote coin where `value` stands on the candle at `at`: a candle's prices are drawn at its trades' rates, its close at the last one's, a high at the coin's dollar high. None past the newest candle, or while no trade on the plot has a dollar price. */
  const rateAt = (at: number, value: number) => {
    const rate = Number(tradeUsd);
    const index = bars.findIndex(({ timestamp }) => timestamp === at);
    const shown = plotted.bars[index];
    // What `withClosings` takes from the rate now, for a trade without dollars, says nothing about that trade.
    if (!shown || !(kept.size || bars.some(({ rate, closing }) => rate || closing))) return undefined;
    const quote = now ? closed : withClosings(bars, kept, { trades, interval, quoteDecimals, now: rate, running: bucket });
    const dollars = atPeaks(dollarBars(quote, rate, 1), interval, plotPeaks(allTimeHigh, memeDecimals, 1));
    const near = (["close", "high", "low", "open"] as const).reduce((best, key) => Math.abs(shown[key] - value) < Math.abs(shown[best] - value) ? key : best);
    return dollars[index]![near] / quote[index]![near] || undefined;
  };
  return { ...plotted, rateAt, raw: closed, revalue };
}

/** The coin's dollar highs of this visit on the plot's scale, oldest first. None when they are not known there. */
function plotPeaks(high: LifetimeHigh | null, memeDecimals: number | null, coins: number | null): readonly DollarPeak[] {
  if (!high?.usd || high.listed || memeDecimals === null || !coins) return [];
  const scale = 10 ** memeDecimals * coins;
  return [...high.before ?? [], { usd: high.usd, at: high.usdAt }].map(({ usd, at }) => ({ usd: usd * scale, at }));
}

/** The start of the bucket now in, moving on at each bucket boundary: a candle is finished then, trade or no trade. */
function useBucketStart(interval: CandleInterval): number {
  const [now, setNow] = useState(() => Date.now());
  const start = candleBucketStart(interval, now);
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), start + candleIntervalMs(interval) - Date.now() + 50);
    return () => window.clearTimeout(timer);
  }, [now, start, interval]);
  return start;
}

/** Within a screen of the oldest candle, the ones before it are asked for. */
function askOlder(chart: Chart, older: OlderCandles | null | undefined, from: number) {
  const room = (chart.getSize("candle_pane", "main")?.width ?? 0) / chart.getBarSpace().bar;
  const first = chart.getDataList()[Math.max(0, from)];
  if (older && room && first && from < room) older.ask(room, first.timestamp);
}

const newestInView = (chart: Chart, { realTo }: VisibleRange = chart.getVisibleRange()) => realTo >= chart.getDataList().length - 1;

/** The highest price of all bars while the plot does not show it, else null. */
function hiddenPeak(bars: readonly { high: number }[], visible: readonly { high: number }[], y: (value: number) => number | null, height: number): number | null {
  const peak = bars.reduce((high, bar) => Math.max(high, bar.high), 0);
  const row = peak ? y(peak) : null;
  if (row === null) return null;
  // A manual price zoom can still hide the peak after its time comes back into view.
  return row < 0 || row > height || visible.every(bar => bar.high < peak) ? peak : null;
}

/** The thinnest candles a chart zooms out to, px: a full page of them fits a small desktop plot. */
const MIN_BAR_SPACE = .1;

/**
 * What a chart opens on. `readable`: the newest candles at a readable width. `recent`: the same, closer when an old peak
 * flattens them. `whole`: every candle, however thin: only what a person asks for with a double click or reset.
 */
type OpeningView = "readable" | "recent" | "whole";

/** Sets the opening viewport from barFit; dense histories scroll from their newest bar. Says whether it leaves out bars on a desktop. */
function fitBars(chart: Chart, { width, scale }: { width: number; scale: number }, showActivity: boolean, opens: OpeningView, now: number | null, { lane, more }: Readonly<{ lane: number; more: boolean }>) {
  const bars = chart.getDataList();
  const count = bars.length;
  const period = chart.getPeriod();
  const inset = period?.type === "second" && period.span === 1 ? Math.max(0, lane - 12) : 0;
  // Older candles on their way take their place on the left: these do not move for them.
  const normal = chartBarFit(width, scale + inset, more ? Infinity : count);
  const plot = width - (chart.getSize("candle_pane", "yAxis")?.width ?? 72);
  const capacity = Math.max(1, Math.floor((plot - Math.max(lane, normal.offset)) / normal.space));
  const recent = opens === "recent" ? recentBarCount(bars, capacity, now) : null;
  const thin = count > capacity && opens === "whole";
  const { space, offset } = recent ? chartBarFit(width, scale, recent)
    : thin ? { space: Math.max(MIN_BAR_SPACE, (plot - 2 * normal.offset) / count), offset: normal.offset } : normal;
  chart.setBarSpace(space);
  chart.setOffsetRightDistance(Math.max(lane, offset));
  if (showActivity) {
    const end = initialBarEnd(bars, thin ? count : capacity);
    if (end < count - 1) chart.scrollToDataIndex(end);
    else chart.scrollToRealTime();
  }
  return recent !== null || (opens === "recent" && count > capacity);
}

type Palette = Readonly<Record<"up" | "down" | "ink" | "muted" | "grid" | "card" | "ink2" | "info" | "warn" | "violet" | "tint1" | "tint2" | "tint3" | "family", string>>;

/** The page's tokens resolved to colours the canvas can use, and the grid's from them. */
function palette(element: HTMLElement): Palette {
  const tokens = { up: "--coin-chart-up", down: "--coin-chart-down", ink: "--ink", muted: "--muted", card: "--card", ink2: "--ink-2", info: "--info", warn: "--warn", violet: "--series-1", tint1: "--ink-tint-1", tint2: "--ink-tint-2", tint3: "--ink-tint-3" };
  return { ...tokenColors(element, tokens), grid: gridColor(element), family: getComputedStyle(element).fontFamily };
}

/** What turns a price the viewer drew at into its place on the plot. */
function drawingScale({ quoteType, quoteSymbol, tradeUsd }: MarkerUnits, dollar: boolean, coins: number | null): PlotScale {
  return { dollar, quote: quoteType ?? quoteSymbol, rate: Number(tradeUsd) || null, coins };
}

/** The first UTC day with a VWAP. A daily candle is a day's whole trading: an average inside it says nothing. */
function useVwapFrom(interval: CandleInterval): number {
  const firstFullDay = useContext(FirstFullDay);
  return dailyCandles(interval) ? Infinity : firstFullDay;
}

function alertPaint(element: HTMLElement | null): AlertPaint | null {
  if (!element) return null;
  const { warn, card, family } = palette(element);
  return { line: warn, chip: faded(warn, .2), text: card, card, family };
}

function drawingPaint(element: HTMLElement | null): DrawingPaint | null {
  if (!element) return null;
  const { up, down, ink, card } = palette(element);
  return { up, down, ink, card, upFill: faded(up, .14), downFill: faded(down, .14) };
}

/** `color`, as the browser resolves it, at `opacity`. */
function faded(color: string, opacity: number): string {
  return `rgba(${(channels(color) ?? [0, 0, 0]).join(", ")}, ${opacity})`;
}

/** Volume bars under the price, in the candle colours, faded; the readout carries their value, so the pane has no legend. */
function volumeCreate(colors: Palette): IndicatorCreate {
  return { name: "VOL", id: "VOL", paneId: VOLUME_PANE, calcParams: [], precision: 2, createTooltipDataSource: () => ({ name: "", calcParamsText: "", features: [], legends: [] }), styles: { bars: [{ upColor: faded(colors.up, .5), downColor: faded(colors.down, .5), noChangeColor: faded(colors.muted, .5) }] } };
}

/** A phone's volume: faint bars on the price pane's floor, in the candle colours (kline-studies `BLAST_FLOOR_VOLUME`). */
function floorVolumeCreate(colors: Palette): IndicatorCreate<unknown, unknown, FloorVolumeColors> {
  return { name: BLAST_FLOOR_VOLUME, id: FLOOR_VOLUME, paneId: "candle_pane", extendData: { up: faded(colors.up, .3), down: faded(colors.down, .3), flat: faded(colors.muted, .3) } };
}

/**
 * The candles' own part of the styles. A line is the library's area with nothing under it.
 * It is ink: blue is the VWAP's and the bands'.
 */
function candleStyle(style: ChartStyleId, { ink }: Palette): DeepPartial<Styles["candle"]> {
  const fill = (opacity: number) => faded(ink, style === "area" ? opacity : 0);
  return {
    type: STYLE_TYPES[style],
    area: { lineColor: ink, lineSize: 2, value: "close", backgroundColor: [{ offset: 0, color: fill(.02) }, { offset: 1, color: fill(.24) }], point: { show: false } },
  };
}

function themeStyles(colors: Palette): DeepPartial<Styles> {
  const { up, down, ink, muted, grid, card, family } = colors;
  const text = { color: muted, size: 12, family };
  const label = { color: card, family };
  const tones = {
    up: { color: up, borderColor: up, wickColor: up },
    down: { color: down, borderColor: down, wickColor: down },
    flat: { color: muted, borderColor: muted, wickColor: muted },
    held: { color: faded(muted, .45), borderColor: faded(muted, .45), wickColor: faded(muted, .45) },
  };
  return {
    // The background: solid and faint, so a dashed line is always a price. The library draws it under everything.
    grid: { horizontal: { color: grid, style: "solid" }, vertical: { show: false } },
    candle: {
      type: "candle_solid",
      // A bucket nothing traded in carries the last price and is drawn faint, never as a trade (`barTone`).
      bar: ({ current, prev }) => tones[barTone(current, prev?.close)],
      // `last` only styles our own line and tag at the price now (`BLAST_PRICE_NOW`).
      priceMark: { high: { color: muted, textFamily: family }, low: { color: muted, textFamily: family }, last: { show: false, upColor: up, downColor: down, noChangeColor: muted, text: label } },
      // The readout over the plot carries the bar's time, prices and volume.
      tooltip: { showRule: "none" },
    },
    // Only the Indicators menu's panes fill their tooltip (a legend at the pane's top left, latest bar or the hovered one);
    // every study on the price pane returns an empty one, so the readout keeps its corner (`useChartIndicators`).
    indicator: {
      bars: [{ upColor: up, downColor: down, noChangeColor: muted }],
      tooltip: { showRule: "always", offsetLeft: 8, offsetTop: 4, title: { show: true, showName: true, showParams: false, ...text, size: 11 }, legend: { ...text, size: 11 } },
    },
    xAxis: { axisLine: { color: grid }, tickLine: { color: grid }, tickText: text },
    yAxis: { axisLine: { color: grid }, tickLine: { color: grid }, tickText: text },
    separator: { color: grid },
    crosshair: { horizontal: { line: { color: muted }, text: { ...label, backgroundColor: ink, borderColor: ink } }, vertical: { line: { color: muted }, text: { ...label, backgroundColor: ink, borderColor: ink } } },
    // The graduation chip's text, on the axis colour.
    overlay: { text: { color: card, family } },
  };
}
