import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import clsx from "clsx";
import { TradersMenu, type KeyLine, type Overlays } from "#web/components/blast-ui/blocks/coin/TradeLevelSettings.tsx";
import { useTradeLevels, LevelControls } from "./use-trade-levels.ts";
import { ChartPriceStatus } from "#web/components/blast-ui/blocks/coin/ChartPriceStatus.tsx";
import { PlotSkeleton } from "#web/components/blast-ui/blocks/coin/PlotSkeleton.tsx";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { useCandleTrade } from "./chart-trade-context.ts";
import { liveStartOf } from "./older-seconds.ts";
import { useOlderSeconds, type ReadOlder } from "./use-older-seconds.ts";
import { PoolCandleChart } from "#web/components/charts/PoolCandleChart.tsx";
import type { KLineCoinChartProps } from "#web/components/charts/kline/KLineCoinChart.tsx";
import { loadCoinRenderer, loadedCoinRenderer } from "#web/components/charts/kline/coin-renderer.ts";
import dynamic from "next/dynamic";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { FullscreenPanel, useFullscreenPanel } from "#web/components/blast-ui/kit/FullscreenPanel.tsx";
import { PriceCurrencySelect } from "#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx";
import { ChartDrawMenu } from "#web/components/blast-ui/blocks/coin/ChartDrawMenu.tsx";
import type { DrawTool } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import { useCoinDrawings } from "./coin-drawings.ts";
import { firstFullDay, vwapMissing } from "./vwap-days.ts";
import { useMobileChartLayout } from "#web/components/charts/use-mobile-chart-layout.ts";
import { ChartStyleMenu } from "#web/components/blast-ui/blocks/coin/ChartStyleMenu.tsx";
import { ChartPictureMenu } from "#web/components/blast-ui/blocks/coin/ChartPictureMenu.tsx";
import { CHART_STYLES, parseChartStyle, type ChartStyleChoice, type ChartStyleId } from "#web/components/blast-ui/blocks/coin/chart-styles.ts";
import { useChartPicture } from "./chart-picture.ts";
import { ChartIndicatorsMenu, IndicatorRows, type IndicatorChoice } from "#web/components/blast-ui/blocks/coin/ChartIndicatorsMenu.tsx";
import { indicatorPanes, onThePrice, parseIndicators, parseSettings, savedSettings, toggleIndicator, withIndicatorParams, type ChartIndicatorId, type IndicatorSettings } from "#web/components/blast-ui/blocks/coin/chart-indicators.ts";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { CheckboxInput } from "#web/components/blast-ui/kit/Checkbox.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { CoinHistoryEmpty } from "#web/components/blast-ui/blocks/coin/CoinHistoryEmpty.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { CHART_PERIODS } from "#web/components/blast-ui/blocks/coin/chart-periods.ts";
import { CoinChartToolsOpen, intradayMoves } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { ChartRow, type LandedDate } from "./ChartRow.tsx";
import { PhoneChartRow } from "./PhoneChartRow.tsx";
import { PhoneChartSettings } from "./PhoneChartSettings.tsx";
import { parsePriceScale, type PriceScale } from "#web/components/charts/kline/price-scale.ts";
import { BellIcon, ChartCandlesIcon, ExpandIcon, PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { useLaunchWallet, useWalletTrades } from "../activity/wallet-trades";
import { tradeWalletLabels } from "../activity/wallet-labels";
import { walletMarkerKey, type WalletChartTrade, type WalletRipple } from "#web/components/charts/wallet-markers.ts";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode, type RefObject } from "react";
import { mediaStore, stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { ChartUnitChoice } from "./chart-market-cap";
import { savedPreference, saveChartPreference, useChartPreference, type ShownPreference } from "./chart-preferences";
import { AllTimeHigh, useRaiseDollarHigh, useRaiseHighByTrade } from "./use-all-time-high.ts";
import { DEFAULT_MIN_TRADE, MinTrade, parseMinTrade, type MinTradeChoice, type MinTradeSize } from "#web/components/charts/kline/marker-filter.ts";
import { entryPrice, GraduationLevel, graduationNote, KEY_LEVEL_HINTS, KEY_LEVEL_IDS, KEY_LEVEL_LABELS, KeyLevels, NameChartHigh, OrderLevels, type KeyLevelId } from "#web/components/charts/kline/key-levels.ts";
import { useHolderPosition } from "#web/components/social/bonding/HolderLine.tsx";
import { waits } from "#web/components/social/price-alerts/price-alert-model.ts";
import { useAlertChanges } from "#web/components/social/price-alerts/use-alert-changes.ts";
import { usePriceAlertCalls, usePriceAlerts } from "#web/components/social/price-alerts/use-price-alerts.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import { candleBucketStart, candleIntervalMs, comparePrices } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";

import { exactDecimal, exactText, multiplyExact } from "@blast/core/lib/exact-amount.ts";
import { readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";
import { formatPricePerToken, formatTime, shiftDecimal } from "../coin/coin-format";
import { sectionState } from "../coin/coin-view";
import { DataState } from "../primitives/DataState";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { DataTable, type DataTableColumn } from "../primitives/DataTable";
import type { SectionState } from "../primitives/data-state";
import primitives from "../primitives/primitives.module.css";
import { chartsVenue, type ChartSource } from "./chart-client";
import { chartExtents, type DrawnSeries } from "./chart-geometry";
import { useLastTradeWait } from "./last-trade-wait";
import { personTrades, retainCreatorTrades } from "#web/components/charts/kline/people-bubbles.ts";
import { PortalHost } from "#web/components/ui-libraries/portal.ts";
import { ChartMoment, ChartTrader } from "./chart-focus.ts";
import { AlertsOnChart, CandlesOnly, type ChartAlertChoice, ChartCoin, ChartIndicators, ChartIndicatorSettings, ChartLevels, ChartOlder, ChartPicture, ChartReset, ChartPriceAxis, ChartGoal, ChartStyle, CoinPageRanges, CreatorMarks, DrawnOnChart, FirstFullDay, type ChartDrawingChoice, OwnTradeHistory, QuoteCoinType, ShowDevTrades, ShowFollowedTrades, ShowGraduated, ShowOwnTrades } from "#web/components/charts/kline/chart-coin.ts";
import { CHART_RANGES, PRICE_HISTORY_UNAVAILABLE, LIVE_CHART_CONTROLS, controlsReaching, fitControls, rangeInterval, rangeIntervals, LIVE_CHART_SPAN_MS, candleGaps, chartLatestTimestamp, chartOpening, chartSources, needsEarlierCandles, pageTruncated, type ChartCandlePage, type ChartControls, type ChartRange, type ChartRequest, type ChartState, type CandleGap, type SourceState } from "./chart-model";
import { useChartClock } from "./use-chart-clock.ts";
import { onPhoneTurn, useTurnedPhone } from "#web/components/charts/turned-phone.ts";
import { type DrawingHistory, type DrawingStep, NO_HISTORY, retakeStep, stepBetween, withStep } from "./drawing-history.ts";
import { PencilButton, PhoneDrawBar, PhoneFullChartHead } from "./PhoneFullChart.tsx";
import { AllCandleSizes, CandleSizeRow } from "./CandleSizes.tsx";
import styles from "./Chart.module.css";
import { useFollowedTraders } from "#web/components/charts/kline/followed-traders.ts";
import { ChartFirstMarks, useFirstMarksOnce } from "#web/components/charts/kline/first-marks.ts";
import { ChartHeardTrades, ChartTradesFrom, useHeardTrades, type TradesFrom } from "#web/components/charts/kline/sized-trades.ts";
import { ChartPeopleTrades } from "#web/components/charts/kline/chart-people-trades.ts";
import { HeldFloats } from "#web/components/charts/kline/TradeFloats.tsx";
import klineStyles from "#web/components/charts/kline/KLineCoinChart.module.css";
import { NO_VALUE, venueName } from "@blast/core/lib/format.ts";


/** The coin page's chart library loads only when a chart is on screen. */
const LazyPlot = dynamic(loadCoinRenderer, {
  ssr: false,
  loading: () => <PlotPending />,
});

const PlotPending = () => <div data-timing-state="pending"><CompactPlotLoading /></div>;

export function KLineCoinChart(props: KLineCoinChartProps) {
  // The server sends the pending plot, so a page that hydrates starts from it even when the import is already done.
  const hydrated = useHydrated();
  // Pin the renderer for this mount. Finishing a cold import must not replace
  // a live plot, which would discard the visible range and user inspection.
  const [Plot] = useState(() => (hydrated ? loadedCoinRenderer() : undefined) ?? LazyPlot);
  return <Plot {...props} />;
}

export type ChartSourceName = "curve" | "venue";
type ChartViewSource = Omit<ChartSource, "curvePoolKey"> & Readonly<{ curvePoolKey: string | null }>;

const RANGE_WORDS: Readonly<Record<ChartRange, string>> = { live: "Live, the latest trades", "1h": "Last hour", "6h": "Last 6 hours", "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", "365d": "Last 365 days", all: "All history" };

const RANGE_LABEL: Readonly<Record<ChartRange, string>> = {
  live: "Live",
  "1h": "1H",
  "6h": "6H",
  "24h": "24H",
  "7d": "7D",
  "30d": "1M",
  "90d": "3M",
  "365d": "1Y",
  all: "All",
};

type Row = Readonly<{ kind: "candle"; candle: ChartCandlePage["candles"][number] }> | Readonly<{ kind: "gap"; gap: CandleGap }>;

const isBehind = (section: SourceState | null) => section?.state === "unavailable" || section?.state === "stale";
const hasData = (section: SourceState | null): section is Extract<Section<ChartCandlePage>, { data: ChartCandlePage }> =>
  section !== null && (section.state === "available" || section.state === "stale");

const clock = (ms: number) => formatTime(ms);

/**
 * One plotted figure as shown: a price in quote per whole token, cut to seven significant digits, or in USD when the
 * quote's rate is known. With `marketCap` the rate already holds the supply, so the figure is a market cap, read as a
 * dollar total (`$1.2K`), not a unit price.
 */
function figureText(price: string | null, source: ChartViewSource, quoteUsd?: string | null, marketCap = false): string {
  if (price === null || source.memeDecimals === null || source.quoteDecimals === null) return NO_VALUE;
  const rate = exactDecimal(quoteUsd);
  const whole = rate && exactDecimal(shiftDecimal(price, source.memeDecimals - source.quoteDecimals));
  if (!rate || !whole) return `${formatPricePerToken(price, source.memeDecimals, source.quoteDecimals)} ${source.quoteSymbol}`;
  const usd = exactText(multiplyExact(whole, rate));
  return marketCap ? readableUsd(usd) : readableUsdPrice(usd);
}

/** How one source is named: the bonding curve, or its venue's pool. */
function sourceLabel(source: ChartSourceName, venuePoolKey: string | null): string {
  if (source === "curve") return "Bonding curve";
  return venuePoolKey ? `${venueName(venuePoolKey.split(":")[0])} pool` : "Venue pool";
}

function displayState(section: SourceState | null, range: ChartRange): SectionState<ChartCandlePage> {
  if (section === null) return { status: "unavailable", reason: "no venue pool is recorded for the migration" };
  if (section.state === "loading") return { status: "loading" };
  if (range === "live" && section.state === "available" && section.data.candles.length === 0) return { status: "empty" };
  return sectionState(section);
}

/** One source's candles as rows, oldest first, each missing interval between them named. */
function rows(page: ChartCandlePage): Row[] {
  const gaps = candleGaps(page);
  return [
    ...page.candles.map((candle): Row => ({ kind: "candle", candle })),
    ...gaps.map((gap): Row => ({ kind: "gap", gap })),
  ].sort((left, right) => (left.kind === "candle" ? left.candle.bucketStart : left.gap.from) - (right.kind === "candle" ? right.candle.bucketStart : right.gap.from));
}

/** Whether a candle closed above, below or at its open, in words, by exact price order. */
function direction(candle: ChartCandlePage["candles"][number]): string {
  const order = comparePrices(candle.close, candle.open);
  return order > 0 ? "Up" : order < 0 ? "Down" : "Unchanged";
}

function CandleTable({ page, label, source, quoteUsd }: Readonly<{ page: ChartCandlePage; label: string; source: ChartViewSource; quoteUsd?: string | null }>) {
  const prices = poolPrices(source.memeDecimals, source.quoteDecimals, quoteUsd);
  const price = (value: string) => candleTablePrice(prices, source, value);
  const onCandle = (cell: (candle: ChartCandlePage["candles"][number]) => string) => (row: Row) =>
    row.kind === "candle" ? cell(row.candle) : "";
  const columns: DataTableColumn<Row>[] = [
    {
      header: "Interval start (UTC)",
      cell: (row) => row.kind === "candle"
        ? <DateStamp at={row.candle.bucketStart} clock plain />
        : <><DateStamp at={row.gap.from} clock plain /> to <DateStamp at={row.gap.to} clock plain /></>,
    },
    {
      header: "Open",
      numeric: true,
      cell: (row) =>
        row.kind === "candle"
          ? price(row.candle.open)
          : `No trades, no candle: ${row.gap.intervals} interval${row.gap.intervals === 1 ? "" : "s"}`,
    },
    { header: "High", numeric: true, cell: onCandle((candle) => price(candle.high)) },
    { header: "Low", numeric: true, cell: onCandle((candle) => price(candle.low)) },
    { header: "Close", numeric: true, cell: onCandle((candle) => price(candle.close)) },
    { header: "Direction", cell: onCandle(direction) },
    { header: "Volume", numeric: true, cell: onCandle((candle) => candleTableVolume(candle.volumeQuote, source)) },
    {
      header: "Trades",
      numeric: true,
      cell: onCandle((candle) => candle.buys == null || candle.sells == null ? String(candle.trades) : `${candle.buys} buy${candle.buys === 1 ? "" : "s"}, ${candle.sells} sell${candle.sells === 1 ? "" : "s"}`),
    },
  ];
  return (
    <details className={styles.tableDetails}>
      <DisclosureSummary inline>View {label} chart values</DisclosureSummary>
      <DataTable
        caption={`${label} candles, ${page.interval} intervals, oldest first`}
        columns={columns}
        rows={rows(page)}
        rowKey={(row) => (row.kind === "candle" ? `c${row.candle.bucketStart}` : `g${row.gap.from}`)}
      />
    </details>
  );
}

function candleTablePrice(prices: ReturnType<typeof poolPrices>, source: ChartViewSource, value: string) {
  if (source.memeDecimals === null || source.quoteDecimals === null) return NO_VALUE;
  const exact = prices.price(value);
  return prices.usd ? `$${exact}` : `${exact} ${source.quoteSymbol}`;
}

function candleTableVolume(atoms: bigint, { quoteDecimals, quoteSymbol }: ChartViewSource) {
  if (quoteDecimals === null) return NO_VALUE;
  return `${shiftDecimal(atoms.toString(), -quoteDecimals)} ${quoteSymbol}`;
}

const utcDay = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const viewerDay = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

/**
 * Says the chart starts later than the coin when a page may leave older candles unread: only a full page of a capped
 * read. Live reads a fixed five-minute tape, never older history. A longer candle always reaches further back.
 *
 * The day is the one on the time axis: the viewer's own once the page is in their browser, and UTC for days and weeks,
 * which start at 00:00 UTC. `pool`: a pool drawn after its curve, whose candles start the chart.
 */
function LimitedNote({ page, request, range, pool }: Readonly<{ page: ChartCandlePage; request: ChartRequest; range: ChartRange; pool: boolean }>) {
  const hydrated = useHydrated();
  if (range === "live" || !pageTruncated(page, request)) return null;
  const day = hydrated && candleIntervalMs(page.interval) < candleIntervalMs("1d") ? viewerDay : utcDay;
  return <p className={styles.note}>{`${pool ? "Pool prices start" : "Chart starts"} ${day.format(page.candles[0]!.bucketStart)}. Longer candles go further back.`}</p>;
}

/**
 * Each pool keeps its own candles and gap records around the committed migration.
 * The Live line can carry the close before the window without adding a candle.
 * A read failure keeps the source's last answer marked stale.
 */
function useChartViewControls({
  keepContext = false,
  state,
  source,
  omitCurve,
  quoteUsd,
  tradeUsd = quoteUsd,
  marketCap = false,
  unitChoice,
  controls,
  request: historyRequest,
  hidden,
  pending,
  emptyMessage,
  livePreset = false,
  currentPrice,
  diagnostic,
  onControls,
  onToggle,
  onRefresh,
  readOlder,
}: Readonly<{
  state: ChartState;
  source: ChartViewSource;
  omitCurve?: boolean;
  keepContext?: boolean;
  /** Scales every price shown: USD per quote coin, or that times the supply in circulation with `marketCap`. */
  quoteUsd?: string | null;
  /** USD per quote coin for a trade's dollar size; `quoteUsd` when absent. */
  tradeUsd?: string | null;
  /** The prices are the coin's market cap in USD (price × today's supply in circulation). */
  marketCap?: boolean;
  unitChoice?: ChartUnitChoice;
  controls: ChartControls;
  request: ChartRequest;
  hidden: readonly ChartSourceName[];
  pending: boolean;
  emptyMessage?: string;
  livePreset?: boolean;
  currentPrice?: string | null;
  diagnostic?: string;
  /**
   * `exact`: the viewer picked this interval on its own button; keep it even when the range changes too. `passing`: the
   * chart needs it for a date the viewer went to, so it is not their choice for the next visit.
   */
  onControls: (controls: ChartControls, exact?: boolean, passing?: boolean) => void;
  onToggle: (source: ChartSourceName, shown: boolean) => void;
  onRefresh: () => void;
  /** Reads one-second candles from before the live trades; without it Live ends at its oldest trade. */
  readOlder?: ReadOlder;
}>) {
  const live = controls.range === "live";
  const now = useChartClock(1_000, live);
  const { state: held, older } = useOlderSeconds(state, live, readOlder);
  const drawing = chartDrawing({ keepContext, state: held, source, omitCurve, historyRequest, hidden, live, now, currentPrice });
  const visible = drawing.sources.filter(({ name }) => drawing.shown(name));
  // A graduated coin's first view waits for its pool: the curve alone would end the chart at graduation, as if that were now.
  // The curve's own answer may be the first to name that pool, whose read then starts. A graduation with no pool to read waits
  // for none. The pool alone is drawn at once, since the curve only adds older candles. A chart already drawn never goes back
  // to waiting.
  const [begun, setBegun] = useState(false);
  const waiting = !begun && visible.some(({ name, section }) => name === "venue" && (section ? section.state === "loading" : chartsVenue(state.migration?.venuePoolKey ?? null)));
  if (!begun && !waiting && drawing.geometry) setBegun(true);
  const timestamps = visible.flatMap(({ section }) => section && "provenance" in section ? section.provenance?.timestampMs ?? [] : []);
  const timing = {
    "data-timing-state": visible.length > 0 && visible.every(({ section }) => section?.state === "available" || section?.state === "empty") && !drawing.missingPriceUnits
      ? "settled" : "pending",
    "data-timing-as-of": timestamps.length > 0 ? Math.min(...timestamps) : undefined,
  };
  return { source, keepContext, quoteUsd, tradeUsd, marketCap, unitChoice, controls, pending, emptyMessage, livePreset, diagnostic, onControls, onToggle, onRefresh, timing, older, ...drawing, waiting, geometry: waiting ? null : drawing.geometry };
}

const NOT_LIVE = { liveEnd: null, liveStart: null, quietLive: false };

/** What Live draws at `now`. `quietLive`: no trade in its last five minutes. */
function liveWindow(reads: ReturnType<typeof chartSources>, now: number) {
  const liveEnd = candleBucketStart("1s", now) + 1_000;
  const from = liveEnd - LIVE_CHART_SPAN_MS;
  const candles = reads.flatMap(({ section }) => hasData(section) ? section.data.candles : []);
  const liveStart = liveStartOf(reads.flatMap(({ section }) => hasData(section) ? [section.data] : []), from);
  return { liveEnd, liveStart, quietLive: !candles.some(({ bucketStart }) => bucketStart >= from) };
}

function chartDrawing({ keepContext, state, source, omitCurve, historyRequest, hidden, live, now, currentPrice }: Readonly<{
  keepContext: boolean;
  state: ChartState;
  source: ChartViewSource;
  omitCurve?: boolean;
  historyRequest: ChartRequest;
  hidden: readonly ChartSourceName[];
  live: boolean;
  now: number | null;
  currentPrice?: string | null;
}>) {
  const chainTime = chartLatestTimestamp(state);
  const migration = state.migration;
  const venuePoolKey = source.venuePoolKey ?? migration?.venuePoolKey ?? null;
  const reads = chartSources(state).filter(({ name }) => name !== "curve" || (!omitCurve && source.curvePoolKey !== null));
  // A hidden pool cannot roll the selected pool out of Live. Fall back only if the selection has no history.
  const chosen = (name: ChartSourceName) => !hidden.includes(name);
  const selected = reads.filter(({ name }) => chosen(name));
  const windowReads = selected.some(({ section }) => hasData(section) && section.data.candles.length) ? selected : reads;
  const { liveEnd, liveStart, quietLive } = live ? liveWindow(windowReads, Math.max(now ?? 0, chainTime)) : NOT_LIVE;
  const request = liveStart === null ? historyRequest : { ...historyRequest, from: liveStart };
  const holdCurveAfterMigration = live && migration !== null && state.venue?.state === "empty";
  // Whether the reads, before they are cut to the range, hold a trade older than it.
  const from = request.from;
  const olderTrades = from !== undefined && reads.some(({ section }) => hasData(section) && section.data.candles.some((candle) => candle.bucketStart < from && candle.trades > 0));
  // The stream already supplies the newest traded buckets, including those before the range.
  // Widen only the drawing. Keep the requested window for returns, controls and stream updates.
  const contextFrom = earlierContext(reads, hidden, from, keepContext && !live && olderTrades);
  const plotRequest = contextFrom === undefined ? request : { ...request, from: undefined, capped: true };
  const sources = reads.map((read) => priceSource(read, plotRequest, liveStart, source.opening, migration?.timestampMs, holdCurveAfterMigration));
  const label = (name: ChartSourceName) => sourceLabel(name, venuePoolKey);
  const selectable = sources.filter(({ section, carriedClose }) => hasData(section) && (section.data.candles.length > 0 || carriedClose));
  // A hidden pool draws only when it is all there is, which is not known while the chosen one loads.
  const choosing = sources.some(({ name, section }) => chosen(name) && section?.state === "loading");
  const shown = (name: ChartSourceName) => (!choosing && selectable.length === 1 && selectable[0]?.name === name) || chosen(name);

  const drawn: DrawnSeries[] = sources.flatMap(({ name, section, opening, carriedClose }) =>
    hasData(section) && (section.data.candles.length || carriedClose) && shown(name) ? [{
      source: name, page: section.data, opening, carriedClose, observedAt: section.provenance.timestampMs,
      holdAfterMigration: name === "curve" && holdCurveAfterMigration,
    }] : [],
  );
  const latest = drawn.at(-1);
  const close = latest?.page.candles.at(-1)?.close ?? latest?.carriedClose?.price ?? null;
  const hasLatest = latest !== undefined &&
    sources.find(({ name }) => name === latest.source)?.section?.state === "available" &&
    (currentPrice === undefined || (currentPrice === close && latest.source === (venuePoolKey ? "venue" : "curve")));
  // A bounded range runs to blast-infra's committed checkpoint time; all history ends at its last candle.
  const hasPriceUnits = source.memeDecimals !== null && source.quoteDecimals !== null;
  const geometry = hasPriceUnits ? chartExtents(drawn, plotRequest.from, liveEnd ?? (plotRequest.from === undefined ? null : chainTime || null)) : null;
  const missingPriceUnits = Boolean(latest) && !hasPriceUnits;
  return { venuePoolKey, request, migration, sources, selectable, drawn, firstFullDay: firstFullDay(drawn, plotRequest, migration?.timestampMs), olderTrades, contextFrom, quietLive, label, shown, geometry, hasPriceUnits, missingPriceUnits, latestAvailable: hasLatest, latest: close };
}

function earlierContext(reads: ReturnType<typeof chartSources>, hidden: readonly ChartSourceName[], from: number | undefined, enabled: boolean) {
  if (!enabled || from === undefined) return undefined;
  const available = reads.flatMap(({ name, section }) => hasData(section) && section.data.candles.length
    ? [{ name, candles: section.data.candles }] : []);
  const excluded = new Set(hidden);
  const visible = available.length === 1 ? available : available.filter(({ name }) => !excluded.has(name));
  return needsEarlierCandles(visible.flatMap(({ candles }) => candles), from) ? from : undefined;
}

// Live crops to traded seconds after reading the tape. Its first visible trade can still be the launch trade.
function openingRequest(request: ChartRequest, liveStart: number | null, full: ChartCandlePage, page: ChartCandlePage) {
  const wholeStart = liveStart !== null && page.candles[0] === full.candles[0] && full.truncated === false;
  return wholeStart ? { ...request, from: undefined } : request;
}

function priceSource(
  { name, section: read }: ReturnType<typeof chartSources>[number],
  request: ChartRequest,
  liveStart: number | null,
  launch: ChartViewSource["opening"],
  migrationAt: number | undefined,
  holdCurveAfterMigration: boolean,
) {
  if (!hasData(read)) return { name, section: read, opening: undefined };
  const from = request.from;
  const candles = from === undefined ? read.data.candles : read.data.candles.filter(({ bucketStart }) => bucketStart >= from);
  const carryFrom = name === "venue" && liveStart !== null ? Math.max(liveStart, migrationAt ?? liveStart) : liveStart;
  const mayCarry = name === "venue" || migrationAt === undefined || holdCurveAfterMigration || (carryFrom !== null && carryFrom < migrationAt);
  // The window starts on a trade where it can: a close is carried in only to a pool that has none there.
  const previous = liveStart !== null && mayCarry && candles[0]?.bucketStart !== liveStart
    ? read.data.candles.findLast(({ bucketStart }) => bucketStart < liveStart)
    : undefined;
  const carriedClose = previous && carryFrom !== null ? { timestampMs: carryFrom, price: previous.close } : undefined;
  const page = { ...read.data, candles };
  if (!candles.length && !carriedClose && read.state === "available") {
    return { name, section: { ...read, state: "empty" as const, data: page }, opening: undefined };
  }
  const opening = chartOpening(page, openingRequest(request, liveStart, read.data, page), launch);
  const first = candles[0];
  if (!opening || !first) return { name, section: { ...read, data: page }, opening, carriedClose };

  // The first indexed trade can fall in a later bucket. Its pre-trade price is still the launch price.
  const { price } = opening;
  const candle = {
    ...first,
    open: price,
    high: comparePrices(price, first.high) > 0 ? price : first.high,
    low: comparePrices(price, first.low) < 0 ? price : first.low,
  };
  return { name, section: { ...read, data: { ...page, candles: [candle, ...candles.slice(1)] } }, opening, carriedClose };
}

export function ChartView({ compact, ...props }: Parameters<typeof useChartViewControls>[0] & Readonly<{ compact?: boolean }>) {
  const view = useChartViewControls(props);
  const pools = view.sources.filter(({ name }) => view.shown(name)).flatMap(({ name }) => (name === "curve" ? view.source.curvePoolKey : view.venuePoolKey) ?? []);
  return <HeldFloats live={view.controls.range === "live"} pools={pools}>{compact ? <CompactChart view={view} /> : <FullChart view={view} />}</HeldFloats>;
}

function FullChart({ view }: Readonly<{ view: ChartViewControls }>) {
  const { source, venuePoolKey, quoteUsd, tradeUsd, marketCap, controls, migration, selectable, drawn, shown, geometry, missingPriceUnits, latest, latestAvailable } = view;
  return (
    <div className={styles.chart} {...view.timing}>
      <ChartControlsPanel view={view} />

      <ChartLegend view={view} />

      {selectable.length > 1 && selectable.every(({ name }) => !shown(name)) ? (
        <p className={styles.note}>No chart series selected.</p>
      ) : null}

      {geometry ? (
        <ChartFigure key={`${controls.range}:${controls.interval}`} quoteUsd={quoteUsd} tradeUsd={tradeUsd} marketCap={marketCap} drawn={drawn} migrationAt={migration?.timestampMs} venuePoolKey={venuePoolKey} geometry={geometry} latest={latest} latestAvailable={latestAvailable} source={source} controls={controls} />
      ) : null}

      {geometry && !marketCap && exactDecimal(quoteUsd) ? <p className={styles.note}>USD prices use the current {source.quoteSymbol} rate.</p> : null}
      {missingPriceUnits ? <p className={styles.note}>Price units couldn’t load.</p> : null}

      <ChartSourcePages view={view} />
    </div>
  );
}

function ChartRangeFields({ view, compact = false }: Readonly<{ view: ReturnType<typeof useChartViewControls>; compact?: boolean }>) {
  const { controls, onControls } = view;
  return (
    <>
      <label className={styles.control} data-live-range={controls.range === "live" || undefined}>
        <span>Range</span>
        <SelectField size={compact ? "lg" : "md"} value={controls.range} onChange={(event) => {
          const range = event.target.value as ChartRange;
          onControls(range === "live" ? LIVE_CHART_CONTROLS : fitControls({ ...controls, range }));
        }}>
          {view.livePreset && <option value="live">Live · each trade</option>}
          {CHART_RANGES.map((range) => (
            <option key={range} value={range}>{RANGE_LABEL[range]}</option>
          ))}
        </SelectField>
      </label>
      {controls.range !== "live" && <label className={styles.control}>
        <span>Interval</span>
        <SelectField size={compact ? "lg" : "md"} value={controls.interval} onChange={(event) => onControls({ ...controls, interval: event.target.value as ChartControls["interval"] })}>
          {rangeIntervals(controls.range).map((interval) => (
            <option key={interval} value={interval}>{interval}</option>
          ))}
        </SelectField>
      </label>}
    </>
  );
}

function ChartControlsPanel({ view }: Readonly<{ view: ReturnType<typeof useChartViewControls> }>) {
  const { onRefresh, pending } = view;
  return (
    <div className={styles.controls}>
      <ChartRangeFields view={view} />
      <KitButton size="xs" onClick={onRefresh} disabled={pending} loading={pending} loadingLabel="Refreshing chart">Refresh chart</KitButton>
    </div>
  );
}

function PhoneChartFilters({ view, indicators, chartStyle, picture }: Readonly<{ indicators: IndicatorChoice; view: ChartViewControls; chartStyle: ChartStyleChoice; picture: ReturnType<typeof useChartPicture> }>) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { controls, unitChoice } = view;
  const { range, interval } = controls;
  const compact = useContext(CoinChartToolsOpen) !== null;
  const page = useContext(CoinPageRanges);
  const moves = page && intradayMoves(page).join(" · ");
  return <>
    <DisclosureButton className={clsx(styles.timeframe, toolbar.action)} variant="ghost" leadingIcon={<ChartCandlesIcon />} size="md" aria-haspopup="dialog" aria-expanded={open} data-interval-menu=""
      aria-label={`Chart range and interval: ${RANGE_WORDS[range]} · ${interval} candles`} onClick={() => setOpen(true)}>
      {compact ? `${interval} candles` : <>{range === "live" || range === "30d" ? `${RANGE_LABEL[range]} · ` : ""}{interval}</>}
    </DisclosureButton>
    <KitWindow open={open} onOpenChange={setOpen}>
      <KitWindowPopup title="Chart settings">
      <div className={styles.chartSettings}>
        <fieldset>
          <legend>Time range</legend>
          {moves && <p className={styles.intraday}>Price change · {moves}</p>}
          <div className={styles.choices}>
            {CHART_PERIODS.map(period => <KitButton key={period.range} size="lg" className={toolbar.filter}
              aria-pressed={range === period.range}
              aria-label={`Show ${period.duration} · ${period.candles} candles`}
              onClick={() => view.onControls({ range: period.range, interval: period.interval }, true)}>{period.label}</KitButton>)}
            <KitButton size="lg" className={toolbar.filter} aria-pressed={range === "all" && !interval.endsWith("s")}
              onClick={() => view.onControls({ range: "all", interval: rangeInterval("all") })}>All history</KitButton>
          </div>
        </fieldset>
        <fieldset>
          <legend>Candle size</legend>
          <AllCandleSizes controls={controls} livePreset={!!view.livePreset} onControls={view.onControls} phone />
        </fieldset>
        {unitChoice && <fieldset>
          <legend>Show</legend>
          <Seg aria-label="Chart unit" className={toolbar.control} size="lg" items={[{ value: "market-cap", label: "Market cap" }, { value: "price", label: "Price" }]}
            value={unitChoice.value} onValueChange={unitChoice.onChange} />
        </fieldset>}
        <fieldset>
          <legend>Chart style</legend>
          <div className={styles.choices}>
            {CHART_STYLES.map(({ id, label }) => <KitButton key={id} size="lg" className={toolbar.filter} aria-pressed={chartStyle.value === id} onClick={() => chartStyle.set(id)}>{id === "hollow" ? "Hollow" : label}</KitButton>)}
          </div>
        </fieldset>
        {page && <fieldset>
          <legend>Indicators</legend>
          <IndicatorRows kind="price" choice={indicators} touch />
        </fieldset>}
        <KitButton block size="lg" disabled={!view.geometry} onClick={picture.share}>Save picture</KitButton>
        <ChartLegend view={view} inFilters />
      </div>
      <KitButton block size="lg" variant="primary" onClick={close}>Done</KitButton>
      </KitWindowPopup>
    </KitWindow>
  </>;
}

function ChartFilters({ view, ranges }: Readonly<{ view: ChartViewControls; ranges: boolean }>) {
  const { range, interval } = view.controls;
  // Opening focuses the card itself, which the browser does without scrolling; focusing its first field scrolled the page.
  const card = useRef<HTMLDivElement>(null);
  return (
    <Popover.Root>
      <Popover.Trigger render={<DisclosureButton
        aria-label={range === "live" ? "Chart range: Live, the latest trades" : `Chart range and interval: ${RANGE_LABEL[range]} · ${interval}`}
        variant="ghost"
        size="md"
        className={clsx(styles.filterTrigger, ranges && toolbar.action)}
      >
        {ranges ? <span className={styles.interval}><ChartCandlesIcon />{range === "live" || range === "30d" ? `${RANGE_LABEL[range]} · ` : ""}<span className={styles.filterInterval}>{interval}</span></span> :
          <span>{RANGE_LABEL[range]}{range !== "live" && <span className={styles.filterInterval} aria-hidden="true"> · {interval}</span>}</span>}
      </DisclosureButton>} />
      <PopoverSurface
        positioner={{ align: "end", sideOffset: 8, collisionPadding: 12, className: styles.filterLayer }}
        popup={{ className: styles.filters, ref: card, initialFocus: card }}
      >
        <Popover.Title className={primitives.srOnly}>Chart filters</Popover.Title>
        <ChartRangeFields view={view} compact />
        <ChartLegend view={view} inFilters />
        <Popover.Close render={<KitButton size="lg" variant="text" className={styles.filterClose}>Close</KitButton>} />
      </PopoverSurface>
    </Popover.Root>
  );
}

function ChartSourcePages({ view }: Readonly<{ view: ReturnType<typeof useChartViewControls> }>) {
  const { sources, shown, label, source, quoteUsd, request, controls } = view;
  return <>{sources.map(({ name, section }) => shown(name) ? <SourceCandles key={name} name={name} section={section} label={label(name)} source={source} quoteUsd={quoteUsd} request={request} range={controls.range} afterCurve={drawnAfterCurve(view, name)} /> : null)}</>;
}

function SourceCandles({ name, section, label, source, quoteUsd, request, range, afterCurve }: Readonly<{
  name: ChartSourceName;
  section: SourceState | null;
  label: string;
  source: ChartViewSource;
  quoteUsd?: string | null;
  request: ChartRequest;
  range: ChartRange;
  afterCurve: boolean;
}>) {
  const empty = name === "curve" ? "No bonding-curve trades in this range." : `No ${label} swaps in this range.`;
  return (
    <section className={styles.source} aria-label={`${label} candles`}>
      <h3 className={styles.sourceTitle}>{label}</h3>
      <DataState
        state={displayState(section, range)}
        subject={`${label} candles`}
        loading={`Loading ${label.toLowerCase()} candles`}
        empty={empty}
        recovery="Chart history refreshes automatically."
      >
        {(page) => (
          <>
            <LimitedNote page={page} request={request} range={range} pool={afterCurve} />
            <CandleTable page={page} label={label} source={source} quoteUsd={quoteUsd} />
          </>
        )}
      </DataState>
    </section>
  );
}

function ChartFigure({ contextFrom, drawn, migrationAt, venuePoolKey, geometry, latest, latestAvailable, source, controls, compact = false, waits = false, traders = true, quoteUsd, tradeUsd = quoteUsd, marketCap = false, candleTrade }: Readonly<{
  contextFrom?: number;
  drawn: readonly DrawnSeries[];
  migrationAt?: number;
  venuePoolKey: string | null;
  geometry: NonNullable<ReturnType<typeof chartExtents>>;
  latest: string | null;
  latestAvailable: boolean;
  source: ChartViewSource;
  controls: ChartControls;
  compact?: boolean;
  /** The first draw still waits for the trade list (`useLastTradeWait`). */
  waits?: boolean;
  /** The compact chart's Traders switch: bubbles on the bars. */
  traders?: boolean;
  candleTrade?: ReturnType<typeof useCandleTrade>;
  quoteUsd?: string | null;
  tradeUsd?: string | null;
  marketCap?: boolean;
}>) {
  const deployer = useLaunchWallet();
  const activity = useWalletTrades();
  const liveTrade = useCandleTrade();
  const walletTrades = useMemo(() => chartWalletTrades(activity, deployer, source.curvePoolKey), [activity, deployer, source.curvePoolKey]);
  const venue = venuePoolKey?.split(":")[0];
  const graduation = venue ? `Graduated to ${venueName(venue)}` : "Graduated";
  const label = figureLabel(source, controls, geometry, { compact, quoteUsd, marketCap, graduation, migrationAt }) + (contextFrom === undefined ? "" : " Includes earlier candles.");
  return (
    <figure className={styles.figure}>
      {compact ? null : <p className={styles.axis} aria-hidden="true">
        <>Last {figureText(latestAvailable ? latest : null, source, quoteUsd, marketCap)} · </>High {figureText(geometry.highest, source, quoteUsd, marketCap)} · Low {figureText(geometry.lowest, source, quoteUsd, marketCap)}
      </p>}
      <div className={compact ? styles.compactCanvas : styles.canvas}>
        {compact
          ? <QuoteCoinType value={source.quoteType ?? null}>{waits ? <PlotPending /> : <KLineCoinChart key={`${source.curvePoolKey ?? source.venuePoolKey}:${controls.interval}:${controls.range}`} sources={drawn} interval={controls.interval} memeDecimals={source.memeDecimals} quoteDecimals={source.quoteDecimals} quoteUsd={quoteUsd ?? null} tradeUsd={tradeUsd ?? null} marketCap={marketCap} quoteSymbol={source.quoteSymbol} latestAvailable={latestAvailable} label={label} traders={traders} trade={candleTrade} migrationAt={migrationAt} />}</QuoteCoinType>
          : <PoolCandleChart latestAvailable={latestAvailable} walletTrades={walletTrades} ripple={walletRipple(walletTrades, liveTrade, controls.interval)} trade={candleTrade} label={label} compact={compact} rollingWindow={controls.range === "live"} memeDecimals={source.memeDecimals} quoteDecimals={source.quoteDecimals} quoteUsd={quoteUsd} marketCap={marketCap} sources={drawn} migrationAt={migrationAt} migrationLabel={venue ? <>Graduated to <DexIdentity venue={venue} /></> : graduation} quoteSymbol={source.quoteSymbol} from={geometry.start} to={geometry.end} />}
      </div>
    </figure>
  );
}

/** The tagged wallets' trades (deployer, top traders…) the chart marks, each on its own pool. */
function chartWalletTrades(activity: ReturnType<typeof useWalletTrades>, deployer: ReturnType<typeof useLaunchWallet>, curvePoolKey: string | null): WalletChartTrade[] {
  return activity.flatMap((row): WalletChartTrade[] => {
    const labels = tradeWalletLabels(row, deployer);
    if (!row.actor || !labels.length) return [];
    const trade = { cursor: row.position, address: row.actor, timestampMs: row.timestampMs, labels };
    switch (row.kind) {
      case "curve_buy":
      case "curve_sell":
        return curvePoolKey ? [{ ...trade, poolKey: curvePoolKey, side: row.kind === "curve_buy" ? "buy" : "sell" }] : [];
      case "venue_buy":
      case "venue_sell":
        return row.source ? [{ ...trade, poolKey: row.source, side: row.kind === "venue_buy" ? "buy" : "sell" }] : [];
      default:
        return [];
    }
  });
}

/** The figure's accessible name: what is plotted (for market cap, its basis), over which range, and the graduation when it is in view. */
function figureLabel(source: ChartViewSource, controls: ChartControls, geometry: NonNullable<ReturnType<typeof chartExtents>>, { compact, quoteUsd, marketCap, graduation, migrationAt }: Readonly<{ compact: boolean; quoteUsd?: string | null; marketCap: boolean; graduation: string; migrationAt?: number }>): string {
  const plotted = marketCap ? "market cap in USD" : `price in ${exactDecimal(quoteUsd) ? "USD" : source.quoteSymbol}`;
  const metric = !compact ? plotted : `${plotted} and volume in ${source.quoteSymbol}`;
  const rate = compact ? `the ${source.quoteSymbol} price in USD of its time` : `today's ${source.quoteSymbol} price in USD`;
  const basis = marketCap ? ` Each price times today's supply in circulation, at ${rate}.` : "";
  const markerVisible = migrationAt !== undefined && migrationAt >= geometry.start && migrationAt <= geometry.end;
  const event = markerVisible ? ` ${graduation} on ${clock(migrationAt)}.` : "";
  return `${source.symbol} ${metric}.${basis} ${RANGE_WORDS[controls.range]}, ${controls.interval} intervals.${event}`;
}

function walletRipple(trades: readonly WalletChartTrade[], live: ReturnType<typeof useCandleTrade>, interval: ChartControls["interval"]): WalletRipple | null {
  if (!live) return null;
  const tagged = trades.find(row => row.cursor === live.trade.cursor && row.poolKey === live.poolKey && row.side === live.trade.side);
  if (!tagged) return null;
  return {
    cursor: tagged.cursor,
    receivedAt: live.receivedAt,
    markerKey: walletMarkerKey(tagged.poolKey, tagged.side, candleBucketStart(interval, tagged.timestampMs)),
  };
}

function ChartLegend({ view, inFilters = false }: Readonly<{ view: ReturnType<typeof useChartViewControls>; inFilters?: boolean }>) {
  const { selectable, shown, label, onToggle, migration, venuePoolKey } = view;
  const venue = venuePoolKey?.split(":")[0];
  if (selectable.length < 2 && (!migration || inFilters)) return null;
  return (
    <fieldset className={styles.legend} data-in-filters={inFilters || undefined}>
      <legend className={primitives.srOnly}>Chart series</legend>
      {selectable.length > 1 ? selectable.map(({ name }) => (
        <label key={name} className={styles.legendItem}>
          <CheckboxInput checked={shown(name)} onChange={(event) => onToggle(name, event.target.checked)} />
          {!inFilters && <span className={styles.swatch} data-source={name} aria-hidden="true" />}
          {name === "venue" && venue ? <DexIdentity venue={venue} /> : label(name)}
        </label>
      )) : null}
      {migration && !inFilters ? (
        <span className={styles.legendItem}>
          <span className={styles.swatch} data-marker="legend" aria-hidden="true" />
          Graduation
        </span>
      ) : null}
    </fieldset>
  );
}

type ChartViewControls = ReturnType<typeof useChartViewControls>;
/** Keep a page of creator marks above the plot that remounts on each range.
 * The live tape keeps rolling even with the Traders overlay hidden. */
function LaunchMarks({ children }: Readonly<{ children: ReactNode }>) {
  const coin = useContext(ChartCoin);
  const deployer = useLaunchWallet();
  const activity = useWalletTrades();
  const recent = useMemo(() => coin && deployer
    ? personTrades(activity.filter(row => row.actor === deployer), deployer, null, null)
    : [], [activity, coin, deployer]);
  const [kept, setKept] = useState(() => ({ coin, deployer, recent, trades: retainCreatorTrades([], recent) }));
  const sameLaunch = kept.coin === coin && kept.deployer === deployer;
  if (!sameLaunch || kept.recent !== recent) {
    setKept({ coin, deployer, recent, trades: retainCreatorTrades(sameLaunch ? kept.trades : [], recent) });
  }
  return <CreatorMarks value={kept.trades}>{children}</CreatorMarks>;
}

/** A phone's own choices are its own also while it is held sideways, as wide as a tablet. */
function useOnPhone(): boolean {
  const upright = usePhoneLayout(), turned = useTurnedPhone();
  return upright || turned;
}

/** On phones only draw layers the viewer has explicitly enabled, unless the choice starts `shown` there too. */
function useShownPreference(key: ShownPreference | "wallet-tags" | "dev-trades" | "followed-trades", shown = false) {
  const saved = useChartPreference(key);
  const phone = useOnPhone();
  const [chosen, setChosen] = useState<boolean>();
  // Only the viewer's own trades sit on the candles until they ask for other people's (Jose, 30 December).
  const others = key === "wallet-tags" || key === "dev-trades" || key === "followed-trades";
  return {
    on: chosen ?? (others || (phone && !shown) ? saved === "shown" : saved !== "hidden"),
    toggle(next: boolean) {
      setChosen(next);
      saveChartPreference(key, next ? "shown" : "hidden");
    },
  };
}

// Enabling the graduation line on a wide chart must leave the phone plot clear.
function useGraduationPreference() {
  const desktop = useShownPreference("key-graduation");
  const phone = useShownPreference("phone-key-graduation");
  return useOnPhone() ? phone : desktop;
}

const NO_KEY_LEVELS = [] as const;
const NO_INDICATORS: readonly ChartIndicatorId[] = [];

/** The indicators the viewer turned on, none until they pick one; the choice is remembered for every coin. */
function useIndicatorList(name: "indicators" | "phone-indicators") {
  const saved = useChartPreference(name);
  const [chosen, setChosen] = useState<readonly ChartIndicatorId[]>();
  // A fresh array would tear down and recreate every saved study on each price update.
  const on = useMemo(() => chosen ?? parseIndicators(saved), [chosen, saved]);
  const save = (next: readonly ChartIndicatorId[]) => {
    setChosen(next);
    saveChartPreference(name, next.join(","));
  };
  return { on, save };
}

/** A phone keeps its own list, so what is on at a desk never covers its small plot, and only draws on the price: a pane would push the ranges down. The numbers are shared. */
function useIndicatorChoice(phone: boolean): IndicatorChoice {
  const desk = useIndicatorList("indicators");
  const pocket = useIndicatorList("phone-indicators");
  const priceOnly = useMemo(() => onThePrice(pocket.on), [pocket.on]);
  const on = phone ? priceOnly : desk.on;
  const { save } = phone ? pocket : desk;
  const savedNumbers = useChartPreference("indicator-settings");
  const [numbers, setNumbers] = useState<IndicatorSettings>();
  const settings = useMemo(() => numbers ?? parseSettings(savedNumbers), [numbers, savedNumbers]);
  return {
    on, settings, toggle: (id, shown) => save(toggleIndicator(on, id, shown)), clear: () => save([]),
    adjust(id, params) {
      // Another tab may have changed another indicator since this one opened.
      const stored = savedPreference("indicator-settings");
      const next = withIndicatorParams(stored ? parseSettings(stored) : settings, id, params);
      setNumbers(next);
      saveChartPreference("indicator-settings", savedSettings(next));
    },
  };
}

/** Live and history remember independent choices across coins. */
function useChartStyleChoice(name: "style" | "live-style"): ChartStyleChoice {
  const saved = useChartPreference(name);
  const [chosen, setChosen] = useState<ChartStyleId>();
  return {
    value: chosen ?? parseChartStyle(saved, name === "live-style" ? "heikin-ashi" : "candles"),
    set(value) {
      setChosen(value);
      saveChartPreference(name, value);
    },
  };
}

/** The smallest trade drawn as a marker: $100 until the viewer picks another size, which is remembered. */
function useMinTradeChoice(): MinTradeChoice {
  const saved = useChartPreference("min-trade");
  const [chosen, setChosen] = useState<MinTradeSize>();
  return {
    value: chosen ?? parseMinTrade(saved),
    set(value) {
      setChosen(value);
      saveChartPreference("min-trade", String(value));
    },
  };
}

const atomsPerCoin = (decimals: number) => 10n ** BigInt(decimals);

/** The reference lines with data on this coin, each with its switch, and the ones switched on for the chart. */
function useKeyLevels(view: ChartViewControls) {
  const coin = useContext(ChartCoin);
  const allTimeHigh = useContext(AllTimeHigh);
  const ath = allTimeHigh?.price ?? null;
  const athUsd = allTimeHigh?.usd ?? null;
  useRaiseDollarHigh(coin, view.drawn, athUsd, allTimeHigh?.listed);
  const trade = useCandleTrade();
  const charted = view.drawn.some(({ page }) => page.poolKey === trade?.poolKey);
  useRaiseHighByTrade(coin, charted ? trade : null, view.tradeUsd, view.source.quoteDecimals, allTimeHigh !== null);
  // Strings, not the context's object, so a page render that leaves them unchanged redraws no line.
  const graduationLevel = useContext(GraduationLevel);
  const graduation = graduationLevel?.price ?? null;
  const graduationTarget = graduationLevel?.target ?? null;
  // The position card's own record: the line shows only what the card can show.
  const { asset } = useHolderPosition(view.keepContext ? coin : null);
  // What the viewer paid goes with their balances.
  const { amountsHidden } = useShellPrefs();
  const entry = amountsHidden ? null : entryPrice(asset?.basis_usd_exact ?? asset?.basis_usd, asset?.tracked_balance, view.tradeUsd, view.source.quoteDecimals);
  const switches: Record<KeyLevelId, ReturnType<typeof useShownPreference>> = {
    ath: useShownPreference("key-ath"), graduation: useGraduationPreference(), entry: useShownPreference("key-entry"), orders: useShownPreference("key-orders"),
  };
  const orders = useContext(OrderLevels);
  const known = { ath: ath !== null, graduation: graduation !== null, entry: entry !== null, orders: orders.length > 0 };
  // Only while a trader's trades are open beside the chart, and with no switch: their own average.
  const opened = useContext(ChartTrader)?.averageBuyUsd;
  const { memeDecimals, quoteDecimals } = view.source;
  const theirPrice = memeDecimals === null ? null : entryPrice(opened, atomsPerCoin(memeDecimals), view.tradeUsd, quoteDecimals);
  const theirUsd = memeDecimals === null || !opened ? null : Number(opened) / 10 ** memeDecimals;
  const lines: KeyLine[] = KEY_LEVEL_IDS.filter(id => known[id])
    .map(id => ({ id, label: KEY_LEVEL_LABELS[id], hint: KEY_LEVEL_HINTS[id], ...switches[id] }));
  const [athOn, graduationOn, entryOn, ordersOn] = [switches.ath.on, switches.graduation.on, switches.entry.on, switches.orders.on];
  const shown = useMemo(() => [
    athOn && ath !== null && { id: "ath" as const, price: ath, usd: athUsd },
    graduationOn && graduation !== null && { id: "graduation" as const, price: graduation, note: graduationNote(graduationTarget) },
    entryOn && entry !== null && { id: "entry" as const, price: entry },
    ...(ordersOn ? orders : []),
    theirPrice !== null && { id: "entry" as const, price: theirPrice, usd: theirUsd, label: "Their average" },
  ].filter(level => level !== false), [theirPrice, theirUsd, ath, athUsd, graduation, graduationTarget, entry, orders, athOn, graduationOn, entryOn, ordersOn]);
  return { lines, shown, switches };
}

function ExpandChartButton({ expanded, trigger, toggle, phone, row }: Readonly<{
  /** `row`: one of the even steps under a phone's chart. */
  phone: boolean; row: boolean;
  expanded: boolean; trigger: RefObject<HTMLButtonElement | null>; toggle: () => void;
}>) {
  const compact = useContext(CoinChartToolsOpen) !== null;
  if (compact) return <KitButton className={styles.fullScreenAction} ref={trigger} size="lg" aria-haspopup="dialog" onClick={toggle}>
    {expanded ? "Exit full screen" : "Full screen"}
  </KitButton>;
  return <IconButton ref={trigger} size="sm" tone={phone && !row ? "matte" : "muted"} className={row ? undefined : styles.expand}
    aria-label={expanded ? "Exit full screen" : "Full screen"} aria-haspopup="dialog"
    onClick={toggle}>
    <ExpandIcon expanded={expanded} size={18} />
  </IconButton>;
}

/**
 * The coin page's chart: one row of controls, including the unit, range and Traders.
 * Status messages sit below the plot so they leave candles and volume visible.
 */
function CompactChartTitle({ view }: Readonly<{ view: ChartViewControls }>) {
  const { source, quoteUsd, marketCap, geometry } = view;
  const unit = geometry && (exactDecimal(quoteUsd) ? "USD" : source.quoteSymbol);
  return <h2 className={styles.unitTitle}>{marketCap ? "Market cap" : "Price"}{unit ? <span> · {unit}</span> : null}</h2>;
}

/** The pool whose trades the Overlays menu sorts into groups; null for a chart outside a coin page. */
function groupedPool(view: ChartViewControls): string | null {
  if (!view.keepContext) return null;
  if (view.venuePoolKey && view.shown("venue")) return view.venuePoolKey;
  return view.shown("curve") ? view.source.curvePoolKey : null;
}

/** "Hide overlays" holds for the next coin too, on every chart with the Overlays `menu`: its button is the way back. */
function useOverlaysShown(menu: boolean) {
  const { on, toggle } = useShownPreference("overlays", true);
  const visible = on || !menu;
  const candlesOnly = useContext(CandlesOnly);
  return [visible, toggle, visible && !candlesOnly] as const;
}

/**
 * Where the coin on the chart keeps its trades: every pool's in one list, the curve's and the venue's alike. A graduated
 * sale's coin has no such list, only its pool's.
 */
function useTradesFrom(view: ChartViewControls, pool: string | null): TradesFrom | null {
  const coin = useContext(ChartCoin);
  const listed = !useContext(OwnTradeHistory);
  const { curvePoolKey, expected } = view.source;
  const { venuePoolKey } = view;
  const merged = curvePoolKey !== null || listed ? coin : null;
  return useMemo(() => pool === null ? null : {
    source: merged ? { coinType: merged } : { poolKey: pool },
    expected,
    pools: [curvePoolKey, venuePoolKey].filter(key => key !== null),
  }, [merged, pool, expected, curvePoolKey, venuePoolKey]);
}

/** Apart from the studies, so a trade that comes in works out no level again. */
function HeardTrades({ from, children }: Readonly<{ from: ReturnType<typeof useTradesFrom>; children: ReactNode }>) {
  return <ChartHeardTrades value={useHeardTrades(from)}>{children}</ChartHeardTrades>;
}

function ChartStudies({ view, visible, children }: Readonly<{ view: ChartViewControls; visible: boolean; children: ReactNode }>) {
  // PoolChart captures Coin-page context before sale embeds install their own marker provider.
  const { source } = view;
  const pool = groupedPool(view);
  const from = useTradesFrom(view, pool);
  // Only a Blast curve and its pool have their trades labelled, so only their coin has whales worth a search.
  const whalesFrom = source.curvePoolKey === null ? null : from;
  const levels = useTradeLevels({ expected: source.expected, pool, from: whalesFrom, quoteUsd: view.quoteUsd,
    memeDecimals: source.memeDecimals, quoteDecimals: source.quoteDecimals, marketCap: view.marketCap });
  const groups = levels?.result?.levels;
  const firstMarks = useFirstMarksOnce();
  return <LevelControls value={levels}><ChartTradesFrom value={from}><HeardTrades from={from}><ChartFirstMarks value={firstMarks}>
    <ChartLevels value={visible && groups?.length ? groups : null}>{children}</ChartLevels>
  </ChartFirstMarks></HeardTrades></ChartTradesFrom></LevelControls>;
}

function useChartTraders(keepContext: boolean) {
  const coin = useContext(ChartCoin);
  const traders = useShownPreference("wallet-tags");
  const dev = useShownPreference("dev-trades");
  const launcher = useLaunchWallet();
  const allVenues = useContext(ChartPeopleTrades) !== null;
  const creator = keepContext && coin && launcher && !allVenues ? dev : undefined;
  return { traders, creator, allVenues };
}

function canKeepInterval(view: ChartViewControls, previous: ChartViewControls) {
  const { source } = view;
  // A graduated coin's curve can answer before its pool. Drawn alone, it would show the coin's oldest candles.
  const newest = view.sources.findLast(({ name }) => view.shown(name));
  return (view.geometry ? newest?.section?.state === "loading" : loadingBars(view))
    && (view.controls.range === previous.controls.range || view.controls.interval !== previous.controls.interval)
    && source.curvePoolKey === previous.source.curvePoolKey && view.venuePoolKey === previous.venuePoolKey
    && source.symbol === previous.source.symbol && view.marketCap === previous.marketCap
    && (view.quoteUsd === null) === (previous.quoteUsd === null)
    && !view.sources.some(({ name, section }) => view.shown(name) && section?.state === "unavailable");
}

// A manual interval choice has two independent states until history arrives:
// the selected controls and the last plotted interval. Automatic changes skip this.
function useIntervalTransition(view: ChartViewControls) {
  const [previous, setPrevious] = useState<ChartViewControls | null>(null);
  const retained = previous && canKeepInterval(view, previous) ? previous : null;
  if (previous && !retained) setPrevious(null);
  const reset = useRef<(() => void) | null>(null);
  const choose = (next: ChartControls, exact?: boolean, passing?: boolean) => {
    const sameRange = next.range === view.controls.range;
    // Without a chart there is no view to reset. The size it waits on can be its own guess, which the press makes a choice.
    if (sameRange && next.interval === view.controls.interval && (reset.current || view.geometry)) return reset.current?.();
    // While one switch still loads, the next keeps the same chart: the view between them was never on screen.
    const current = view.geometry && !view.sources.some(({ name, section }) => view.shown(name) && isBehind(section)) ? view : null;
    setPrevious(retained ?? current);
    view.onControls(next, exact, passing);
  };
  /** What is on screen: the last chart, without a current price, until the next one is ready. */
  const plotted = retained ? { ...retained, latestAvailable: false } : view;
  return { retained, plotted, choose, reset };
}

function useSavedScale(name: "scale" | "phone-scale") {
  const saved = useChartPreference(name);
  const [chosen, setChosen] = useState<PriceScale>();
  return [chosen ?? parsePriceScale(saved), (next: PriceScale) => {
    setChosen(next);
    saveChartPreference(name, next);
  }] as const;
}

/** The price axis's spacing, remembered for phones and wider screens apart, and whether it fits the candles by itself. */
function usePriceScale(phone: boolean) {
  const desk = useSavedScale("scale"), pocket = useSavedScale("phone-scale");
  const [value, set] = phone ? pocket : desk;
  const [auto, follows] = useState(true);
  const control = useRef<((auto: boolean) => void) | null>(null);
  const axis = useMemo(() => ({ scale: value, follows, control }), [value]);
  return { axis, scale: { value, set, auto, setAuto: (next: boolean) => control.current?.(next) } };
}

/** A date that candles cannot be read for is given up after this long, so it never moves the chart later. */
const DATE_WAIT_MS = 30_000;

/**
 * The moment the viewer asked to see. Candles too short to reach it give way to the next size up that does. The moment is
 * over once the chart is there, or the viewer picks another size or range (`pick`).
 */
function useChartDate(view: ChartViewControls, switching: boolean, choose: (next: ChartControls, exact?: boolean, passing?: boolean) => void) {
  const { controls } = view;
  const [goal, setGoal] = useState<Readonly<{ at: number }> | null>(null);
  const [landed, setLanded] = useState<LandedDate | null>(null);
  // A trade pressed in the page's list. Each press counts, also the same one again.
  const moment = useContext(ChartMoment);
  const [answered, setAnswered] = useState(moment?.request);
  if (moment && moment.request !== answered) {
    setAnswered(moment.request);
    setLanded(null);
    setGoal({ at: moment.timestampMs });
  }
  // A graduated coin's pool can answer before its curve, which has the candles from before.
  const waiting = view.sources.some(({ name, section }) => view.shown(name) && section?.state === "loading");
  useEffect(() => {
    if (!goal) return;
    const giveUp = setTimeout(() => setGoal(null), DATE_WAIT_MS);
    return () => clearTimeout(giveUp);
  }, [goal]);
  function older() {
    if (switching || waiting) return true;
    const next = goal && controlsReaching(goal.at, controls, Date.now());
    if (next) choose(next, true, true);
    return next !== null;
  }
  function done(candle: number) {
    if (goal) setLanded({ asked: goal.at, candle });
    setGoal(null);
  }
  function pick(next: ChartControls, exact?: boolean) {
    setGoal(null);
    choose(next, exact);
  }
  return { asking: goal && { goal, waiting: switching || waiting, older, done }, landed, pick, go: (at: number) => { setLanded(null); setGoal({ at }); } };
}

/** `full`: the chart is full screen. */
function useCompactLayout(full: boolean) {
  const coin = useContext(ChartCoin);
  const small = usePhoneLayout();
  // Full screen keeps the phone's chart when the phone is turned, though it is as wide as a tablet then.
  const turned = useTurnedPhone() && full;
  // The terminal can resolve its width while the streamed chart is still waiting for its seed.
  // Match the server toolbar until this chart boundary hydrates, then apply the live panel state.
  const panel = useContext(CoinChartToolsOpen);
  const hydrated = useHydrated();
  const tools = hydrated && !turned ? panel : null;
  const phone = tools !== null || small || turned;
  const pageRanges = useContext(CoinPageRanges) !== null;
  const ranges = pageRanges || (phone && coin !== null);
  // A phone's coin page has every control in the row under its plot, and none over it.
  const below = (small || turned) && pageRanges;
  return { tools, phone, pageRanges, ranges, below, scaled: !phone || below };
}

/** The viewer's drawings on the page's coin. The frame of a pressed coin has no coin yet: its own chart draws them. */
function useDrawings(page: boolean): ChartDrawingChoice | null {
  const coin = useContext(ChartCoin);
  const [drawings, save] = useCoinDrawings(page ? coin : null);
  const [tool, pick] = useState<DrawTool | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpenState] = useState(false);
  const [made, setHistory] = useState(NO_HISTORY);
  return useMemo(() => {
    if (!page || coin === null) return null;
    // Another coin's changes are not this one's to take back.
    const history = made.coin === coin ? made : { ...NO_HISTORY, coin };
    const change: typeof save = (next) => {
      const steps: DrawingStep[] = [];
      save(all => {
        const after = next(all);
        steps.push(stepBetween(all, after));
        return after;
      });
      const [step] = steps;
      if (step?.length) setHistory(withStep(history, coin, step));
    };
    const back = history.past.at(-1);
    const [again, ...later] = history.future;
    const retake = (step: DrawingStep, goesBack: boolean, next: (done: readonly DrawingStep[]) => DrawingHistory) => {
      const done: ReturnType<typeof retakeStep>[] = [];
      save(all => {
        const taken = retakeStep(all, step, goesBack);
        done.push(taken);
        return taken?.drawings ?? all;
      });
      // Null while the drawings are full: the change waits until there is room for it.
      const [taken] = done;
      if (taken) setHistory(next(taken.step.length ? [taken.step] : []));
    };
    const undo = back ? () => retake(back, true, done => ({ coin, future: [...done, ...history.future], past: history.past.slice(0, -1) })) : null;
    const redo = again ? () => retake(again, false, done => ({ coin, past: [...history.past, ...done], future: later })) : null;
    const setOpen = (next: boolean) => {
      if (!next) pick(null);
      setOpenState(next);
    };
    return { drawings, change, tool, pick, picked, setPicked, open, setOpen, undo, redo };
  }, [page, coin, drawings, save, tool, picked, open, made]);
}

/** The viewer's price alerts on the page's coin. Null for a visitor, and until the server answered with their list. */
function useAlertChoice(page: boolean): ChartAlertChoice | null {
  const coin = useContext(ChartCoin);
  const list = usePriceAlerts();
  const calls = usePriceAlertCalls();
  const changes = useAlertChanges(calls, list?.alerts);
  const [open, setOpen] = useState(false);
  return useMemo(() => {
    if (!page || coin === null || !list || !calls || !changes) return null;
    const type = normalizeStructTag(coin);
    return { ...changes, read: calls.read, accountId: calls.accountId, coin: type, alerts: list.alerts.filter(alert => waits(alert) && alert.coin.coin_type === type), open, setOpen };
  }, [page, coin, list, calls, changes, open]);
}

function AlertBell({ alerts }: Readonly<{ alerts: ChartAlertChoice | null }>) {
  if (!alerts) return null;
  const count = alerts.alerts.length;
  return <IconButton tone="muted" size="sm" dot={count > 0} className={styles.phoneTraders} title="Price alert" aria-label={count ? `Price alert, ${count} on this coin` : "Price alert"} data-alert-bell=""
    aria-expanded={alerts.open} onClick={() => alerts.setOpen(!alerts.open)}><BellIcon /></IconButton>;
}

/** Whether the middle of what the screen shows of the plot is the plot itself, not the table or a page over it. */
function plotInView(chart: Element | null | undefined): boolean {
  if (!chart || chart.closest("[inert]")) return false;
  const { top, bottom, left, width } = (chart.querySelector("[data-plot-stage]") ?? chart).getBoundingClientRect();
  const from = Math.max(0, top), to = Math.min(window.innerHeight, bottom);
  if (to <= from) return false;
  const on = document.elementFromPoint?.(left + width / 2, (from + to) / 2);
  return !on || chart.contains(on);
}

/** Turning a phone sideways gives the chart in view the whole screen, and turning it back returns to the page. */
function useTurnToFull(page: boolean, { expanded, trigger, show }: Pick<ReturnType<typeof useFullscreenPanel>, "expanded" | "trigger" | "show">) {
  const byTurning = useRef(false);
  const turn = useEffectEvent((turned: boolean) => {
    if (!turned) {
      if (byTurning.current) show(false);
      return;
    }
    // A sheet, a card or the Buy form is in use, or a keyboard is out: the phone turns, and nothing else.
    if (expanded || document.querySelector("dialog[open], [role=dialog]") || document.activeElement?.matches("input, textarea")) return;
    if (!plotInView(trigger.current?.closest("[data-compact-chart]"))) return;
    byTurning.current = true;
    show(true);
  });
  // Closed by hand, or opened by hand after it: the next turn back is not its own.
  useEffect(() => { if (!expanded) byTurning.current = false; }, [expanded]);
  useEffect(() => page ? onPhoneTurn(turn) : undefined, [page]);
}

/** Drawing takes a mouse. The button is there from the first frame, so the row never shifts. */
function DrawMenu({ drawing }: Readonly<{ drawing: ChartDrawingChoice | null }>) {
  if (useMobileChartLayout()) return null;
  const clear = () => {
    // Only the ones on screen: another tab can have added one since.
    const shown = new Set(drawing?.drawings.map(({ id }) => id));
    drawing?.pick(null);
    drawing?.change(all => all.filter(({ id }) => !shown.has(id)));
  };
  return <ChartDrawMenu count={drawing?.drawings.length ?? 0} disabled={!drawing} pick={tool => drawing?.pick(tool)} clear={clear} className={styles.phoneTraders} />;
}

/** Live and history each keep the style picked for them. */
function useChartStyles() {
  const live = useChartStyleChoice("live-style");
  const history = useChartStyleChoice("style");
  return ({ range, interval }: ChartControls) => range === "live" && interval === "1s" ? live : history;
}

function CompactTools({ ranges, phone, children }: Readonly<{ ranges: boolean; phone: boolean; children: ReactNode }>) {
  return <div className={styles.compactTools} data-range-tools={ranges || undefined} data-phone-tools={(ranges && phone) || undefined}>{children}</div>;
}

/** A phone's controls under its plot. Everywhere else they stand over it. */
function PhoneControls({ below, drawing, view, onControls, expand, settings }: Readonly<{
  /** Over the plot, for full screen: drawing has its pencil there, and the style is the settings' first step. */
  drawing?: ChartDrawingChoice | null;
  below: boolean; view: ChartViewControls; onControls: (next: ChartControls, exact?: boolean) => void; expand: ReactNode;
  settings: Omit<ComponentProps<typeof PhoneSettings>, "unit" | "sources">;
}>) {
  if (!below) return null;
  return <PhoneChartRow controls={view.controls} livePreset={!!view.livePreset} onControls={onControls}>
    {drawing === undefined ? <ChartStyleMenu choice={settings.chartStyle} /> : <PencilButton drawing={drawing} />}
    <PhoneSettings {...settings} share={settings.scale.ready ? settings.share : undefined} unit={view.unitChoice} sources={<ChartLegend view={view} inFilters />} />
    {expand}
  </PhoneChartRow>;
}

/** Over a phone's plot: nothing on the page, and the coin with its controls in full screen. */
function PhoneHead({ full, drawing, controls }: Readonly<{ full: boolean; drawing: ChartDrawingChoice | null; controls: ComponentProps<typeof PhoneControls> }>) {
  if (!full) return null;
  return <PhoneFullChartHead symbol={controls.view.source.symbol}><PhoneControls {...controls} drawing={drawing} /></PhoneFullChartHead>;
}

/** Under the plot: a phone's controls or, in full screen, its drawing tools. Then the ranges, while there is a history to choose from. */
function ChartFoot({ full, empty, drawing, controls, children }: Readonly<{
  full: boolean; empty: boolean; drawing: ChartDrawingChoice | null; controls: ComponentProps<typeof PhoneControls>; children: ReactNode;
}>) {
  const { below } = controls;
  return <>
    {!full && <PhoneControls {...controls} />}
    {full && below && drawing?.open && <PhoneDrawBar drawing={drawing} />}
    {!empty && !(below && full) && children}
  </>;
}

function CompactChart({ view }: Readonly<{ view: ChartViewControls }>) {
  const panel = useFullscreenPanel("[data-compact-chart]");
  const { expanded, trigger, toggle, dialog, closed } = panel;
  const full = !!expanded;
  const { tools, phone, pageRanges, ranges, below, scaled } = useCompactLayout(full);
  useTurnToFull(pageRanges, panel);
  const { traders, creator, allVenues } = useChartTraders(view.keepContext);
  const menu = groupedPool(view) !== null || creator !== undefined;
  const [visible, setVisible, drawn] = useOverlaysShown(menu);
  const minTrade = useMinTradeChoice();
  const own = useShownPreference("own-trades");
  const followedTrades = useShownPreference("followed-trades");
  // Only the Overlays menu can turn it off, so a chart without one never draws it.
  const following = useFollowedTraders(menu).size > 0 ? followedTrades : undefined;
  const keyLevels = useKeyLevels(view);
  // Indicators are a coin page's (and its full screen's); every other chart keeps the bare candles.
  const indicators = { ...useIndicatorChoice(phone), missing: { BLAST_VWAP: vwapMissing(view) } };
  const styleFor = useChartStyles();
  const drawing = useDrawings(pageRanges);
  const alerts = useAlertChoice(pageRanges);
  const { source } = view;
  const { retained, plotted, choose, reset } = useIntervalTransition(view);
  // Of the chart on screen: while the next interval loads, that is still the last one.
  const plottedStyle = ranges ? styleFor(plotted.controls).value : "candles";
  const picture = useChartPicture({ ...plotted, smoothed: plottedStyle === "heikin-ashi" });
  const empty = emptyHistory(view, { pageRanges, retained });
  const { scale, axis } = usePriceScale(below);
  const date = useChartDate(view, retained !== null, choose);
  const choices = { visible, setVisible, traders, dev: creator, allVenues, size: minTrade, own, following, keyLevels };
  const expand = <ExpandChartButton phone={phone} row={below} expanded={full} trigger={trigger} toggle={toggle} />;
  const phoneControls = { below, view, onControls: date.pick, expand, settings: {
    choices, full, chartStyle: styleFor(view.controls), scale: { ...scale, ready: plotted.geometry !== null }, indicators, share: picture.share, alerts,
  } };
  return <AlertsOnChart value={alerts}><DrawnOnChart value={drawing}><CoinChartToolsOpen value={tools}><PortalHost value={expanded}><ChartStudies view={view} visible={visible}>
    <CompactChartFrame head={below ? <PhoneHead full={full} drawing={drawing} controls={phoneControls} /> : <>
      <CompactChartTitle view={view} />
      <CompactTools ranges={ranges} phone={phone}>
        <CompactFilters view={{ ...view, onControls: date.pick }} ranges={ranges} phone={phone} indicators={indicators} chartStyle={styleFor(view.controls)} picture={picture} />
        <PageChartTools page={pageRanges} phone={phone}
          draw={<><DrawMenu drawing={drawing} /><AlertBell alerts={alerts} /></>}
          picture={<ChartPictureMenu download={picture.download} copy={picture.copy} disabled={!plotted.geometry} className={styles.phoneTraders} />}
          expand={expand}>
          {/* Held while the bars load, so the row never shifts when they arrive. */}
          <ChartTradersToggle view={view} phone={phone} iconOnly={ranges} choices={choices} />
        </PageChartTools>
      </CompactTools>
    </>} footer={<ChartFoot full={full} empty={!!empty} drawing={drawing} controls={phoneControls}><ChartRow below={below} external={source.curvePoolKey === null} active={view.controls.range} onRepick={() => reset.current?.()} interval={view.controls.interval} onRange={range => date.pick({ range, interval: rangeInterval(range) }, range !== "all")}
      scale={phone ? undefined : { ...scale, ready: plotted.geometry !== null }} shownInterval={plotted.controls.interval} landed={date.landed} onDate={date.go} /></ChartFoot>} notices={plotted.geometry && <CompactSourceNotices view={plotted} />} timing={view.timing}>
    <ChartLayers visible={drawn} dev={creator} own={own} following={following} minTrade={minTrade} keyLevels={keyLevels} indicators={pageRanges ? indicators.on : NO_INDICATORS} settings={indicators.settings} chartStyle={plottedStyle}>
      <ChartReset value={reset}><ChartPriceAxis value={scaled ? axis : null}><ChartGoal value={date.asking}><ChartPicture value={picture.plot}><FirstFullDay value={plotted.firstFullDay}><CompactChartBody view={plotted} traders={drawn && traders.on} empty={empty} /></FirstFullDay></ChartPicture></ChartGoal></ChartPriceAxis></ChartReset>
    </ChartLayers>
    {retained ? <ChartPriceStatus className={clsx(styles.note, styles.alertCard, styles.intervalStatus)}
      state="refreshing" switching={{ from: retained.controls.interval, to: view.controls.interval }} /> : <CompactStatus view={view} />}
  </CompactChartFrame></ChartStudies></PortalHost>
    {pageRanges && <FullscreenPanel ref={dialog} className={styles.fullChart}
      label={source.symbol + " chart"} onClose={() => { drawing?.setOpen?.(false); closed(); }} />}
  </CoinChartToolsOpen></DrawnOnChart></AlertsOnChart>;
}

/**
 * The coin page's end of the chart row. Phone: unit, full screen, then Overlays (`children`). Desktop: unit, then what
 * draws on the chart (Draw and Overlays), then a picture of it and full screen at the row's end. Elsewhere only Overlays.
 */
function PageChartTools({ page, phone, draw, picture, expand, children }: Readonly<{ draw: ReactNode; picture: ReactNode; page: boolean; phone: boolean; expand: ReactNode; children: ReactNode }>) {
  const compact = useContext(CoinChartToolsOpen) !== null;
  if (!page) return children;
  if (compact) return <><PriceCurrencySelect />{expand}{children}</>;
  if (phone) return <><PriceCurrencySelect size="sm" mark />{expand}{children}</>;
  return <><PriceCurrencySelect size="sm" mark="plain" /><span className={styles.toolRule} aria-hidden="true" />{draw}{children}{picture}{expand}</>;
}

/** What the chart draws besides the candles, as the toolbar's menus set it. */
function ChartLayers({ visible, dev, own, following, minTrade, keyLevels, indicators, settings, chartStyle, children }: Readonly<{
  settings: IndicatorSettings; chartStyle: ChartStyleId; visible: boolean;
  dev?: ReturnType<typeof useShownPreference>; own: ReturnType<typeof useShownPreference>; following?: ReturnType<typeof useShownPreference>; minTrade: MinTradeChoice;
  keyLevels: ReturnType<typeof useKeyLevels>; indicators: readonly ChartIndicatorId[]; children: ReactNode;
}>) {
  return <ShowDevTrades value={visible && (dev?.on ?? true)}><ShowOwnTrades value={visible && own.on}><ShowFollowedTrades value={visible && !!following?.on}><ShowGraduated value={visible}><MinTrade value={minTrade}><KeyLevels value={visible ? keyLevels.shown : NO_KEY_LEVELS}><NameChartHigh value={visible && keyLevels.switches.ath.on}>
    <ChartStyle value={chartStyle}><ChartIndicatorSettings value={settings}><ChartIndicators value={indicators}><LaunchMarks>{children}</LaunchMarks></ChartIndicators></ChartIndicatorSettings></ChartStyle>
  </NameChartHigh></KeyLevels></MinTrade></ShowGraduated></ShowFollowedTrades></ShowOwnTrades></ShowDevTrades>;
}

function CompactFilters({ view, ranges, phone, indicators, chartStyle, picture }: Readonly<{
  indicators: IndicatorChoice;
  view: ChartViewControls; ranges: boolean; phone: boolean;
  chartStyle: ChartStyleChoice; picture: ReturnType<typeof useChartPicture>;
}>) {
  const { unitChoice } = view;
  if (ranges && phone) return <PhoneChartFilters view={view} indicators={indicators} chartStyle={chartStyle} picture={picture} />;
  if (ranges) return <>
    <CandleSizeRow controls={view.controls} onControls={view.onControls} livePreset={!!view.livePreset} />
    <span className={styles.toolRule} aria-hidden="true" />
    <ChartStyleMenu choice={chartStyle} className={styles.phoneTraders} />
    <ChartIndicatorsMenu choice={indicators} className={styles.phoneTraders} />
    {unitChoice && <Seg aria-label="Chart unit" className={styles.unitChoice} size="sm"
      items={[{ value: "market-cap", label: "MCap" }, { value: "price", label: "Price" }]} value={unitChoice.value} onValueChange={unitChoice.onChange} />}
  </>;
  // Intervals and the unit sit on the toolbar, one click each; the picker keeps the range and Live.
  return <>
    {view.controls.range !== "live" && <IntervalButtons controls={view.controls} onControls={view.onControls} />}
    <ChartFilters view={view} ranges={ranges} />
    {unitChoice && <Seg
      aria-label="Chart unit"
      className={styles.unitChoice}
      size="lg"
      items={[{ value: "market-cap", label: "MCap" }, { value: "price", label: "Price" }]}
      value={unitChoice.value}
      onValueChange={unitChoice.onChange}
    />}
  </>;
}

type OverlayState = Readonly<{
  visible: boolean; setVisible: (next: boolean) => void; allVenues: boolean;
  traders: ReturnType<typeof useShownPreference>; dev?: ReturnType<typeof useShownPreference>;
  size: MinTradeChoice; own: ReturnType<typeof useShownPreference>; following?: ReturnType<typeof useShownPreference>; keyLevels: ReturnType<typeof useKeyLevels>;
}>;

/** What the chart can draw over its candles on this coin. A chart that nobody's groups are known for has only everyone's trades. */
function useChartOverlays({ visible, setVisible, traders, dev, allVenues, size, own, following, keyLevels }: OverlayState): Overlays & Readonly<{ allVenues: boolean }> {
  const levels = useContext(LevelControls);
  const groups = levels?.groups;
  const small = useOnPhone();
  function reset() {
    setVisible(true);
    for (const layer of [traders, dev, groups?.smart, following]) layer?.toggle(false);
    for (const layer of [own, ...Object.values(keyLevels.switches)]) layer.toggle(!small);
    levels?.toggle(false);
    size.set(DEFAULT_MIN_TRADE);
  }
  if (!levels && !dev) return { wallets: traders, allVenues, levels: null };
  return { wallets: traders, allVenues, dev, levels, size, own, following, lines: keyLevels.lines, visibility: { on: visible, toggle: setVisible }, reset };
}

function PhoneSettings({ choices, ...settings }: Omit<ComponentProps<typeof PhoneChartSettings>, "overlays"> & Readonly<{ choices: OverlayState }>) {
  return <PhoneChartSettings overlays={useChartOverlays(choices)} {...settings} />;
}

function ChartTradersToggle({ view, phone, iconOnly, choices }: Readonly<{ view: ChartViewControls; phone: boolean; iconOnly: boolean; choices: OverlayState }>) {
  const small = usePhoneLayout();
  const overlays = useChartOverlays(choices);
  const { wallets: traders, allVenues } = overlays;
  if (overlays.visibility) return <TradersMenu phone={small} className={styles.phoneTraders} {...overlays} />;
  if (!view.geometry && !loadingBars(view)) return null;
  if (iconOnly) return <IconButton tone="matte" size={phone ? "lg" : "md"} dot={traders.on} className={styles.phoneTraders}
    aria-label={allVenues ? "Traders, all venues" : "Traders"} aria-pressed={traders.on} onClick={() => traders.toggle(!traders.on)}><PeopleIcon /></IconButton>;
  return <label className={styles.tradersToggle} data-all-venues={allVenues || undefined}>
    <span className={styles.tradersIcon} aria-hidden="true"><PeopleIcon /></span>
    <span className={styles.tradersLabel}>Traders{allVenues ? <small>{" "}All venues</small> : null}</span>
    <Switch size="sm" aria-label={allVenues ? "Traders All venues" : "Traders"} checked={traders.on} onCheckedChange={traders.toggle} />
  </label>;
}

function CompactChartFrame({ head, notices, timing, footer, children }: Readonly<{
  head?: ReactNode; footer?: ReactNode; notices?: ReactNode; timing?: Partial<ChartViewControls["timing"]>; children: ReactNode;
}>) {
  const chart = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const tools = useContext(CoinChartToolsOpen);
  useTradeDockSpace(chart, controls, plot);
  useDesktopPlotFit(chart, plot);
  return <div className={styles.chart} data-compact-chart="" ref={chart}>
    <div className={styles.compactHead} data-coin-panel={tools === null ? undefined : tools ? "open" : "closed"} inert={tools === false} ref={controls}>{head}</div>
    <div className={styles.plotFrame}>
      <div className={styles.plotStage} ref={plot} data-plot-stage="" {...timing}>{children}<div className={styles.rowNote}>{notices}</div></div>
    </div>
    {footer}
  </div>;
}

const stackedSale = mediaStore("(width < 1220px)");

/** Measure the trade bar on phones and on tablets that stack the ticket. */
/**
 * A desktop coin page fits the whole plot, volume and time axis included, in the window: the chart publishes where its
 * plot starts on the page (`--coin-plot-top`) and its CSS sizes the plot to the height left. Phones and stacked layouts
 * size around the Trade dock instead (`useTradeDockSpace`); full screen sizes itself.
 */
function useDesktopPlotFit(chart: RefObject<HTMLDivElement | null>, plot: RefObject<HTMLDivElement | null>) {
  const phone = usePhoneLayout();
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  useLayoutEffect(() => {
    const frame = chart.current;
    const stage = plot.current;
    const page = frame?.closest("[data-coin-page]");
    if (phone || stacked || !frame || !stage || !page) return;
    const measure = () => {
      if (frame.closest("dialog[open]")) return;
      // The document position holds steady as the page scrolls. A pressed coin's cover is fixed, over a page that may be scrolled.
      const scrolled = frame.closest("[data-opening-coin]") ? 0 : window.scrollY;
      frame.style.setProperty("--coin-plot-top", `${Math.ceil(stage.getBoundingClientRect().top + scrolled)}px`);
    };
    const resize = new ResizeObserver(measure);
    // Rows before the plot (the coin header, the toolbar) can wrap without resizing the chart itself.
    for (let row: Element | null = stage; row && row !== page; row = row.parentElement) {
      for (let prior = row.previousElementSibling; prior; prior = prior.previousElementSibling) resize.observe(prior);
    }
    measure();
    window.addEventListener("resize", measure);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", measure);
      frame.style.removeProperty("--coin-plot-top");
    };
  }, [chart, plot, phone, stacked]);
}

function useTradeDockSpace(chart: RefObject<HTMLDivElement | null>, controls: RefObject<HTMLDivElement | null>, plot: RefObject<HTMLDivElement | null>) {
  const phone = usePhoneLayout();
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  const saleStacked = useSyncExternalStore(stackedSale.subscribe, stackedSale.snapshot, () => false);
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- Both observers disconnect and the resize listener is removed below; nested dock attachment uses the same owned observer.
  useLayoutEffect(() => {
    const frame = chart.current;
    const toolbar = controls.current;
    const stage = plot.current;
    const page = frame?.closest("[data-coin-page]");
    if (!frame || !toolbar || !stage || !page) return;
    if (!phone && !(page.hasAttribute("data-sale-page") ? saleStacked : stacked)) return;
    let dock: HTMLElement | null = null;

    const property = "--coin-chart-dock-chrome";
    const strip = frame.querySelector("[data-coin-returns]");
    const actions = page.querySelector("[data-coin-chart-actions]");
    // Under a phone's plot only its own controls share the first screen. The changes and what follows are a scroll away.
    const below = () => frame.querySelector("[data-phone-chart-row]");
    const lastRow = actions ?? strip ?? toolbar;
    const status = stage.querySelector("[data-plot-status]");
    const measure = () => {
      if (!dock || frame.closest("dialog[open]")) return;
      // The document position and the dock's bottom inset hold steady as the page scrolls.
      const plotBounds = stage.getBoundingClientRect();
      const before = plotBounds.top + window.scrollY;
      const bar = dock.getBoundingClientRect().height;
      const bottom = Number.parseFloat(getComputedStyle(dock).bottom) || 0;
      // A lazy canvas replaces an equal-height placeholder without resizing the stage.
      // Measure the status directly so a warning already present at mount still fits.
      const row = below();
      const reserved = status && row ? Number.parseFloat(getComputedStyle(status).minBlockSize) || 0 : 0;
      const after = Math.max(0, (row ?? lastRow).getBoundingClientRect().bottom - plotBounds.bottom)
        + Math.max(0, (status?.getBoundingClientRect().height ?? 0) - reserved);
      frame.style.setProperty(property, `${Math.round(before + bar + bottom + after)}px`);
    };
    // A height write inside the observer can resize the observed plot again
    // mid-delivery. Batch dock and warning changes in the next frame.
    let pending: number | undefined;
    const resize = new ResizeObserver(() => {
      if (pending !== undefined) return;
      pending = window.requestAnimationFrame(() => {
        pending = undefined;
        measure();
      });
    });
    const attachDock = () => {
      dock = page.querySelector<HTMLElement>("[data-coin-trade-dock]");
      if (!dock) return;
      resize.observe(dock);
      measure();
      waiting.disconnect();
    };
    // The trade placement can mount its dock after the chart layout effect.
    const waiting = new MutationObserver(attachDock);
    waiting.observe(page, { childList: true, subtree: true });
    attachDock();
    if (strip) resize.observe(strip);
    if (actions) resize.observe(actions);
    resize.observe(toolbar);
    resize.observe(stage);
    if (status) resize.observe(status);
    if (stage.nextElementSibling) resize.observe(stage.nextElementSibling);
    // Headings and other rows before the plot can wrap without resizing the chart itself.
    for (let row: Element | null = stage; row && row !== page; row = row.parentElement) {
      for (let prior = row.previousElementSibling; prior; prior = prior.previousElementSibling) resize.observe(prior);
    }
    window.addEventListener("resize", measure);
    return () => {
      waiting.disconnect();
      resize.disconnect();
      if (pending !== undefined) window.cancelAnimationFrame(pending);
      window.removeEventListener("resize", measure);
      frame.style.removeProperty(property);
    };
  }, [chart, controls, phone, plot, saleStacked, stacked]);
}

/** Hold the compact plot's space before its pool is known. */
const LOADING_SCALE = { value: "plain", set() {}, auto: true, setAuto() {}, ready: false } as const;

export function CompactChartLoading({ controls, external }: Readonly<{ controls: ChartControls; external?: boolean }>) {
  // A coin page on desktop holds its thin row's height, so the toolbar never grows or shrinks when the pool answers.
  const coinPage = useContext(CoinPageRanges) !== null;
  const phone = usePhoneLayout();
  const thin = coinPage && !phone;
  const head = <div className={styles.compactTools} aria-hidden="true" data-range-tools={thin || undefined}>
    {thin ? <CandleSizeRow controls={controls} livePreset /> : !coinPage && <IntervalButtons controls={controls} />}
  </div>;
  return <CompactChartFrame head={!(coinPage && phone) && head} timing={{ "data-timing-state": "pending" }}
    footer={coinPage && <>{phone && <PhoneChartRow controls={controls} livePreset />}<ChartRow below={phone} active={controls.range} interval={controls.interval} external={external} scale={phone ? undefined : LOADING_SCALE} /></>}>
    <CompactPlotLoading />
    {coinPage && <ChartPriceStatus className={styles.alertSlot} state="ready" />}
  </CompactChartFrame>;
}

/** Preserve the price grid and axes without implying trades before the range answers. */
function CompactPlotLoading() {
  const coinPage = useContext(CoinPageRanges) !== null;
  const phone = usePhoneLayout();
  const saved = useChartPreference("indicators");
  // The room the saved indicator panes will take, held from the first paint (desktop coin page only, as ChartLayers draws them).
  // A narrow terminal draws a phone's indicators, which have no panes.
  const terminal = useContext(CoinChartToolsOpen) !== null;
  const panes = coinPage && !phone && !terminal ? indicatorPanes(parseIndicators(saved)) : 0;
  return <SkeletonRegion label="Loading price history">
    {coinPage ? (
      <PlotSkeleton className={klineStyles.loading} panes={panes} />
    ) : <SkeletonBox className={klineStyles.loading} />}
  </SkeletonRegion>;
}

/** Embedded charts without the return strip keep their range-specific choices. */
function IntervalButtons({ controls, onControls }: Readonly<{ controls: ChartControls; onControls?: (next: ChartControls, exact?: boolean) => void }>) {
  const offered = rangeIntervals(controls.range);
  const items = offered.map(value => ({ value, label: value }));
  return <span className={styles.intervalPicker} data-interval-choices="period"
    data-unset={!items.some(item => item.value === controls.interval) || undefined}>
    <Seg aria-label="Candle interval" size="md" items={items} value={controls.interval}
      onRepick={() => onControls?.(controls)}
      onValueChange={(interval) => onControls?.({ ...controls, interval }, true)} disabled={!onControls} />
  </span>;
}

function CompactStatus({ view }: Readonly<{ view: ChartViewControls }>) {
  const behind = view.geometry ? view.sources.filter(({ name, section }) => view.shown(name) && isBehind(section)) : [];
  const hint = view.geometry && !behind.length ? chartHint(view) : null;
  // Words alone stand in the row kept under the plot, so every range keeps one height (Jose, 2026-12-28).
  const spoken = typeof hint === "string";
  const refreshing = behind.length > 0 && behind.every(({ section }) => section?.state === "stale" && section.reason === "refreshing-snapshot");
  return <>{spoken && <div className={styles.rowNote} role="status" data-live-hint=""><p className={styles.note}>{hint}</p></div>}<ChartPriceStatus className={styles.alertSlot} state={refreshing ? "refreshing" : behind.length ? "delayed" : "ready"}>
    {hint && !spoken ? <p className={clsx(styles.note, styles.alertCard)} data-chart-hint="">{hint}</p> : null}
  </ChartPriceStatus></>;
}

/**
 * What a sparse plot's held bars mean, said as the next move on the card over its foot. Live with no trade in five
 * minutes shows the latest ones and holds the last price; a bounded range with one trade and older ones before it opens onto
 * every trade in one tap. A delayed source cannot say there were no trades: its own alert speaks instead.
 */
function chartHint(view: ChartViewControls) {
  if (view.contextFrom !== undefined || view.sources.some(({ section }) => isBehind(section))) return null;
  const { controls, request, drawn, olderTrades, quietLive } = view;
  if (controls.range === "live") return quietLive ? "Holding the last price. Next trade moves it." : null;
  const from = request.from;
  if (controls.range === "all" || from === undefined) return null;
  const candles = drawn.flatMap(({ page }) => page.candles);
  const trades = candles.reduce((count, candle) => candle.bucketStart >= from ? count + candle.trades : count, 0);
  if (trades !== 1 || !olderTrades) return null;
  return <KitButton size="sm" variant="text" onClick={() => view.onControls(fitControls({ ...controls, range: "all" }))}>Show all trades</KitButton>;
}

// Only a complete, successful read can retire the range strip. A quiet window,
// hidden series, stale read or migration with a missing source still needs its controls.
function emptyHistory(view: ChartViewControls, { pageRanges, retained }: { pageRanges: boolean; retained: ChartViewControls | null }) {
  return pageRanges && !retained && view.controls.range === "all" && !view.geometry && !view.emptyMessage && !view.olderTrades
    && view.sources.length > 0 && view.sources.every(({ name, section }) => view.shown(name) && section?.state === "empty");
}

function EmptyHistory({ view }: Readonly<{ view: ChartViewControls }>) {
  const opening = compactOpeningPrice(view);
  return <CoinHistoryEmpty opening={opening ? openingTitle(view, opening) : undefined} />;
}

function CompactChartBody({ view, traders, empty }: Readonly<{ view: ChartViewControls; traders: boolean; empty: boolean }>) {
  const { source, quoteUsd, tradeUsd, marketCap, controls, migration, venuePoolKey, drawn, geometry, latest, latestAvailable } = view;
  const candleTrade = useCandleTrade();
  const waits = useLastTradeWait({ coin: source.curvePoolKey ?? source.venuePoolKey, interval: controls.interval, drawn: geometry && drawn, quoteUsd, listed: view.keepContext });
  if (empty) return <EmptyHistory view={view} />;
  if (!geometry) return <CompactEmptyChart view={view} />;
  return <ChartOlder value={view.older}><ChartFigure compact waits={waits} contextFrom={view.contextFrom} candleTrade={candleTrade} traders={traders} quoteUsd={quoteUsd} tradeUsd={tradeUsd} marketCap={marketCap} drawn={drawn} migrationAt={migration?.timestampMs} venuePoolKey={venuePoolKey} geometry={geometry} latest={latest} latestAvailable={latestAvailable} source={source} controls={controls} /></ChartOlder>;
}

function CompactEmptyChart({ view }: Readonly<{ view: ReturnType<typeof useChartViewControls> }>) {
  const autoRecover = useContext(CoinPageRanges) !== null;
  const opening = compactOpeningPrice(view);
  const visible = view.sources.filter(({ name }) => view.shown(name));
  const state = `${klineStyles.sized} ${styles.chartEmpty}`;
  if (opening) return <EmptyState className={state} title={openingTitle(view, opening)}>The chart starts with the first trade.</EmptyState>;
  if (view.missingPriceUnits) return <EmptyState className={state} role="alert" title="Price units couldn’t load.">Reload the page to try again.</EmptyState>;
  if (!visible.length) return <EmptyState className={state} title="No chart series selected.">Open chart filters to show a series.</EmptyState>;
  if (loadingBars(view)) return <CompactPlotLoading />;
  // CoinChart retries transient read errors. A refused request can require a different selection.
  const delayed = visible.some(({ section }) => section?.state === "stale"
    || (autoRecover && section?.state === "unavailable" && !section.reason.startsWith("refused:")));
  if (delayed) return <EmptyState className={state} role="status" title="Reconnecting…" />;
  if (visible.some(({ section }) => section?.state === "unavailable" || section === null)) return (
    <EmptyState className={state} role="alert" title={PRICE_HISTORY_UNAVAILABLE} action={
      <KitButton size="lg" onClick={view.onRefresh} loading={view.pending} loadingLabel="Refreshing price history">Try again</KitButton>
    }>
      {view.diagnostic && <DiagnosticCode message={view.diagnostic} generic={PRICE_HISTORY_UNAVAILABLE} />}
    </EmptyState>
  );
  if (view.emptyMessage) return <EmptyState className={state} title={view.emptyMessage} />;
  if ((view.migration || view.olderTrades) && view.controls.range !== "all") return (
    <EmptyState className={state} title={view.migration ? "Graduated" : "Earlier trades"} action={
      <KitButton size="lg" onClick={() => view.onControls(fitControls({ ...view.controls, range: "all" }))}>View launch history</KitButton>
    } />
  );
  if (view.controls.range !== "all") return (
    <EmptyState className={state} title="No trades in this range" action={
      <KitButton size="lg" onClick={() => view.onControls(fitControls({ ...view.controls, range: "all" }))}>Show all trades</KitButton>
    } />
  );
  return <EmptyState className={state} title="No chart history yet" />;
}

function openingTitle(view: ChartViewControls, opening: string): string {
  const figure = figureText(opening, view.source, view.quoteUsd, view.marketCap);
  return `Opening ${view.marketCap ? "market cap" : "price"} ${figure}`;
}

/** Whether a source is a pool whose curve is on the same chart, before it. */
const drawnAfterCurve = (view: ChartViewControls, name: ChartSourceName) => name === "venue" && view.drawn.some(({ source }) => source === "curve");

const loadingBars = (view: ChartViewControls) => view.waiting || view.sources.some(({ name, section }) => view.shown(name) && section?.state === "loading");

function compactOpeningPrice({ migration, hasPriceUnits, source, shown, sources, olderTrades }: ReturnType<typeof useChartViewControls>) {
  if (migration || !hasPriceUnits || olderTrades || !shown("curve") || sources[0]?.section?.state !== "empty") return null;
  return source.opening?.price ?? null;
}

function CompactSourceNotices({ view }: Readonly<{ view: ReturnType<typeof useChartViewControls> }>) {
  if (view.contextFrom !== undefined) return null;
  return <>{view.drawn.map(({ source, page }) =>
    <LimitedNote key={source} page={page} request={view.request} range={view.controls.range} pool={drawnAfterCurve(view, source)} />)}</>;
}
