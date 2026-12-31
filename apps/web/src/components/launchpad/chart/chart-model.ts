// The coin chart's state: each source pool's own candles as blast-infra
// serves them (`/v1/pools/{venue}/{pool_id}/candles`), the committed
// migration between them, and the controls a direct link carries. Nothing
// here makes a candle, fills a gap or moves the migration: missing intervals
// stay missing, and the raw OHLC and volume are the engine's.

import { CANDLE_PAGE, TRADE_PAGE, sourceCandleInterval, candleBucketStart, candleIntervalMs, type Candle, type CandleInterval, type CandleRequest, type MigratedChart, type MigrationMarker, type PoolCandlePage, type PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { CHART_PERIODS_BY_RANGE } from "../../blast-ui/blocks/coin/chart-periods.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";

/** History-only controls retained for existing callers; streaming controls also expose 1s. */
export const OVERVIEW_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const satisfies readonly CandleInterval[];
export const CHART_INTERVALS = ["15s", "30s", "1m", "5m", "15m", "30m", "1h", "4h", "12h", "1d", "1w"] as const satisfies readonly CandleInterval[];
export const LIVE_CHART_INTERVALS = ["1s", ...CHART_INTERVALS] as const;
export type ChartInterval = (typeof LIVE_CHART_INTERVALS)[number];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const LIVE_CHART_SPAN_MS = 5 * 60_000;
/** How far back each range reaches; `all` is the newest page with no lower bound. */
const RANGE_MS = { "1h": HOUR, "6h": 6 * HOUR, "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY, "365d": 365 * DAY, all: null } as const;
type HistoryRange = keyof typeof RANGE_MS;
export type ChartRange = HistoryRange | "live";
export const CHART_RANGES = Object.keys(RANGE_MS) as HistoryRange[];

export type ChartControls = Readonly<{ interval: ChartInterval; range: ChartRange }>;
export const DEFAULT_CHART_CONTROLS = { interval: "15m", range: "all" } as const satisfies ChartControls;
const OTHER_INTERVALS = { "1h": "1m", "6h": "5m", all: "15m", live: "1s" } as const;

/** A bounded range shows at least this many buckets. */
const MIN_RANGE_BUCKETS = 12;

export function rangeInterval(range: ChartRange): ChartInterval {
  if (range === "live" || range === "all" || range === "1h" || range === "6h") return OTHER_INTERVALS[range];
  return CHART_PERIODS_BY_RANGE[range].interval;
}

/**
 * The intervals a range can show: Live is 1s; a bounded range splits into at least
 * `MIN_RANGE_BUCKETS` and at most one page of candles (1H/1d would be one bar);
 * all history takes any history interval.
 */
/**
 * Why a range cannot show an interval, in a few words for its greyed choice ("needs a longer range"): too few of its
 * candles fit the range, or too many. Null when the range shows it, and for Live's own one-second candles.
 */
export function intervalOffReason(range: ChartRange, interval: ChartInterval): string | null {
  if (range === "live" || interval === "1s" || rangeIntervals(range).includes(interval)) return null;
  const span = RANGE_MS[range];
  if (span === null) return null;
  return span / candleIntervalMs(interval) < MIN_RANGE_BUCKETS ? "needs a longer range" : "needs a shorter range";
}

export function rangeIntervals(range: ChartRange): readonly ChartInterval[] {
  if (range === "live") return ["1s"];
  const span = RANGE_MS[range];
  if (span === null) return CHART_INTERVALS;
  return CHART_INTERVALS.filter((interval) => {
    const buckets = span / candleIntervalMs(interval);
    const inputs = Math.ceil(span / candleIntervalMs(sourceCandleInterval(interval))) + 1;
    return buckets >= MIN_RANGE_BUCKETS && inputs <= CANDLE_PAGE.max;
  });
}

/** The controls with an interval their range can show; another interval becomes the range's default. */
export function fitControls(controls: ChartControls): ChartControls {
  return rangeIntervals(controls.range).includes(controls.interval) ? controls : { ...controls, interval: rangeInterval(controls.range) };
}

// ~4 source bars per desktop candle. Leave two slots for partial boundary buckets
// and keep a dense first response well below the API's 2,000-candle ceiling.
const OVERVIEW_BUCKETS = Math.min(800, CANDLE_PAGE.max) - 2;

export function allChartInterval(launchAt: number | undefined, now: number, curveTrades?: number): ChartInterval {
  if (launchAt === undefined) return OTHER_INTERVALS.all;
  const age = Math.max(0, now - launchAt);
  // Candles only exist for occupied minutes. Even if every trade falls in its own
  // minute, 60 bars fit a phone. Keep older launches on the wider history check.
  if (curveTrades !== undefined && curveTrades > 0 && curveTrades <= 60 && age <= OVERVIEW_BUCKETS * candleIntervalMs("15m")) return "1m";
  return OVERVIEW_INTERVALS.find(interval => age <= OVERVIEW_BUCKETS * candleIntervalMs(interval)) ?? "1w";
}

/** What a graduated sale's chart opens on: its whole history, at the candle size its age asks for. */
export function saleOpeningControls(launchedAt: number, now: number): ChartControls {
  return { range: "all", interval: allChartInterval(launchedAt, now) };
}

/** A coin with this many trades in a day is busy. One page of its newest trades is enough to tell. */
const BUSY_DAY_TRADES = TRADE_PAGE.max;

/** What a launch's chart opens on when the viewer has picked nothing: 1 second candles once it is new or busy. */
export function opensOnSeconds(launchedAt: number | undefined, dayTrades: number, now: number): boolean {
  return (launchedAt !== undefined && now - launchedAt < DAY) || dayTrades >= BUSY_DAY_TRADES;
}

/** The same rule for a pool whose day's trades nobody counted: its newest page of trades, oldest first, read at `asOf`. A read that names no time says nothing against it. */
export function busyTape(trades: readonly Pick<PoolTrade, "timestampMs">[], asOf: number | null): boolean {
  const first = trades.at(-BUSY_DAY_TRADES);
  return first !== undefined && (asOf === null || asOf - first.timestampMs < DAY);
}

/** The bucket starts of candles that traded. */
export function tradedBuckets(candles: ChartCandlePage["candles"]): number[] {
  return candles.filter((candle) => candle.volumeQuote > 0n).map((candle) => candle.bucketStart);
}

/** A bounded range with fewer distinct traded candles than this reads as broken on entry, so the chart opens on all history. */
const QUIET_RANGE_CANDLES = 3;

/**
 * Whether a bounded range the viewer did not link to holds under `QUIET_RANGE_CANDLES` distinct traded candles while the coin
 * traded before it: a saved 6H on a quiet coin then opens on all history instead of one candle. Only a read trade
 * before the range counts: a coin created earlier whose first trade is in the range has nothing older to show.
 * `reads` are every pool's read of the range (their tail can reach before it, `chartTailRequest`). It judges only
 * when every read answered: a failed or stale read says nothing about how quiet the coin is.
 */
export function quietRange(controls: ChartControls, reads: readonly Section<Pick<ChartCandlePage, "candles">>[], now: number): boolean {
  const from = chartRequest(controls, now).from;
  if (from === undefined || controls.range === "live" || reads.length === 0) return false;
  if (!reads.every((read) => read.state === "available" || read.state === "empty")) return false;
  const candles = reads.flatMap((read) => read.state === "available" ? read.data.candles : []);
  return needsEarlierCandles(candles, from);
}

/** A graduated venue can have fewer candles in total than make a useful window. */
export function sparseVenue(section: SourceState | null) {
  return section?.state === "empty" || ((section?.state === "available" || section?.state === "stale") &&
    new Set(tradedBuckets(section.data.candles)).size < QUIET_RANGE_CANDLES);
}

/** The range stays selected. Older activity gives an otherwise empty or isolated candle context. */
export function needsEarlierCandles(candles: ChartCandlePage["candles"], from: number): boolean {
  const times = tradedBuckets(candles);
  const traded = new Set(times.filter(at => at >= from));
  const older = times.some(at => at < from);
  return traded.size < QUIET_RANGE_CANDLES && older;
}

/** The one field a link names, or `undefined` when it is absent or doubled. */
function linkedField(search: string, key: string): string | undefined {
  const values = new URLSearchParams(search).getAll(key);
  return values.length === 1 ? values[0] : undefined;
}

/** Whether a link names one valid range: an invalid or doubled `?range=` names none. */
export function linkedRange(search: string): boolean {
  const range = linkedField(search, "range");
  return range === "live" || CHART_RANGES.some((item) => item === range);
}

/** The one valid interval a link names, if any. */
export function linkedInterval(search: string): ChartInterval | undefined {
  const interval = linkedField(search, "interval");
  return LIVE_CHART_INTERVALS.find((item) => item === interval);
}

export const LIVE_CHART_CONTROLS = { interval: "1s", range: "live" } as const satisfies ChartControls;

/**
 * All history at the candle size on screen, or the next one up that reaches back to `at` in a page of candles.
 * Null when that is what is on screen already, so nothing older can be read.
 */
export function controlsReaching(at: number, { range, interval }: ChartControls, now: number): ChartControls | null {
  // Both ends count: the candle that holds the moment and the one still open.
  const reaches = (size: ChartInterval) => {
    const step = candleIntervalMs(sourceCandleInterval(size));
    return Math.floor(now / step) - Math.floor(at / step) + 1 <= CANDLE_PAGE.max;
  };
  const next = CHART_INTERVALS.find(size => candleIntervalMs(size) >= candleIntervalMs(interval) && reaches(size)) ?? "1w";
  return range === "all" && next === interval ? null : { range: "all", interval: next };
}

/** A picked size opens on its newest candles, as close as every other: it lets go of the period that was on. */
export function chooseCandle(interval: ChartInterval): ChartControls {
  return interval === "1s" ? LIVE_CHART_CONTROLS : { interval, range: "all" };
}

export const CHART_CONTROLS_COOKIE = "blast-chart-controls";

type SearchValue = string | readonly string[] | undefined;

/** The controls a coin page URL names (`?interval=…&range=…`); a missing or unknown one is the default. */
export function parseChartControls(
  search: Readonly<Record<string, SearchValue>>,
  fallback: ChartControls = DEFAULT_CHART_CONTROLS,
): ChartControls {
  const pick = <T extends string>(value: SearchValue, allowed: readonly T[], fallback: T): T =>
    typeof value === "string" && allowed.includes(value as T) ? (value as T) : fallback;
  return fitControls({
    interval: pick(search.interval, CHART_INTERVALS, fallback.interval),
    range: pick(search.range, CHART_RANGES, fallback.range === "live" ? DEFAULT_CHART_CONTROLS.range : fallback.range),
  });
}

/** Streaming charts build active 1s candles from trades and recover them over HTTP. */
export function parseLiveChartControls(
  search: Readonly<Record<string, SearchValue>>,
  fallback: ChartControls = DEFAULT_CHART_CONTROLS,
): ChartControls {
  if (search.range === "live" || (search.range === undefined && (search.interval === "1s" || fallback.range === "live"))) return LIVE_CHART_CONTROLS;
  const controls = parseChartControls(search, fallback);
  const interval = LIVE_CHART_INTERVALS.find(interval => interval === search.interval);
  return fitControls({ ...controls, interval: interval ?? (controls.range === fallback.range ? fallback.interval : rangeInterval(controls.range)) });
}

/** Coins whose own choice is kept, newest last. The list travels in a cookie, so it stays short. */
export const COIN_CHOICES = 20;
const COIN_FIELD = "coin.";

/** The end of a launch id or pool key is enough to tell a viewer's few coins apart. A launch and its curve pool share it. */
const coinField = (coin: string) => COIN_FIELD + coin.slice(-10);

type CoinChoice = Readonly<{ range: HistoryRange; interval?: ChartInterval }>;

function parseCoinChoice(value: string | undefined): CoinChoice | undefined {
  const [name, size] = value?.split("~") ?? [];
  const range = CHART_RANGES.find(item => item === name);
  return range && { range, interval: CHART_INTERVALS.find(item => item === size) };
}

/** The range the viewer last chose on this coin, with the candle size when they chose one there too. */
export function coinChoice(saved: string, coin: string): CoinChoice | undefined {
  return parseCoinChoice(linkedField(saved, coinField(coin)));
}

/** Keeps `choice` as this coin's newest and forgets the coins past `COIN_CHOICES`. */
export function keepCoinChoice(fields: URLSearchParams, coin: string, { range, interval }: CoinChoice): void {
  fields.delete(coinField(coin));
  fields.set(coinField(coin), interval ? `${range}~${interval}` : range);
  for (const [key] of coinChoices(fields).slice(0, -COIN_CHOICES)) fields.delete(key);
}

/** Every coin's valid saved choice, oldest first. */
export function coinChoices(fields: URLSearchParams): [key: string, value: string][] {
  return [...fields].filter(([key, value]) => key.startsWith(COIN_FIELD) && key.length <= COIN_FIELD.length + 10 && parseCoinChoice(value));
}

/** Seconds are a trading view across tokens. A link always takes precedence. */
function tradingSeconds(saved: string, search: string) {
  if (linkedRange(search) || linkedInterval(search)) return;
  const interval = linkedField(saved, "seconds");
  if (interval === "1s" || interval === "15s" || interval === "30s") return interval;
}

/** No link names a range or a candle size, and the viewer picked neither, on this coin or another: a first visit. */
export function choseNothing(saved: string, search: string, coin: string): boolean {
  return !linkedInterval(search) && !tradingSeconds(saved, search) && !linkedRange(search) && !linkedRange(saved) && !coinChoice(saved, coin);
}

/** Whether all history has a candle size the viewer set for this coin, by link or by choice. Otherwise its age sets it. */
export function choseAllInterval(saved: string, search: string, coin: string): boolean {
  if (linkedInterval(search)) return true;
  const seconds = tradingSeconds(saved, search);
  if (seconds === "15s" || seconds === "30s") return true;
  const own = coinChoice(saved, coin);
  return own?.range === "all" && own.interval !== undefined;
}

/**
 * What a chart opens on: the link, then the viewer's choice on this coin, then their latest choice on any coin, then `initial`.
 * `live`: a launch's own chart. `livePreset`: the chart offers Live, so a link may name it.
 */
export function preferredChartControls(saved: string, search: string, initial: ChartControls, coin: string, live = true, livePreset = live): ChartControls {
  const url = (key: string) => linkedField(search, key);
  const stored = (key: string) => linkedField(saved, key);
  const parse = live || livePreset ? parseLiveChartControls : parseChartControls;
  if (live && !livePreset && url("range") === "live") return initial;
  if (livePreset && url("interval") === "1s" && !linkedRange(search)) return LIVE_CHART_CONTROLS;
  const seconds = tradingSeconds(saved, search);
  if (seconds === "1s" && livePreset) return LIVE_CHART_CONTROLS;
  if (seconds === "15s" || seconds === "30s") return { range: "all", interval: seconds };
  const own = coinChoice(saved, coin);
  const savedRange = own?.range ?? parse({ range: stored("range") }, initial).range;
  const range = parse({ range: url("range") }, { ...initial, range: savedRange }).range;
  const direct = linkedInterval(search);
  if (direct && direct !== "1s" && !linkedRange(search)) return chooseCandle(direct);
  const options = [url("interval"), own?.range === range ? own.interval : undefined];
  // All history's candle size follows each coin's age, so another coin's never carries over.
  if (range !== "all") options.push(stored(`interval.${range}`), range === stored("range") ? stored("interval") : undefined);
  const chosen = options.find(value => LIVE_CHART_INTERVALS.some(interval => interval === value));
  return parse({ interval: chosen, range }, { range, interval: range === initial.range ? initial.interval : rangeInterval(range) });
}

/** The query string of a direct link to these controls. */
export function chartSearch(controls: ChartControls): string {
  return `?${new URLSearchParams({ interval: controls.interval, range: controls.range }).toString()}`;
}

/**
 * One source's bounded read for a set of controls. `capped` when the range
 * holds more candles than one page (or is all history), so a full page may
 * leave older candles of it unread.
 */
export type ChartRequest = CandleRequest & Readonly<{ capped: boolean }>;

/**
 * The one bounded page each source is read with: the range's whole candles,
 * from the bucket that holds its start, at most a page (the newest when the
 * range holds more).
 */
export function chartRequest(controls: ChartControls, now: number): ChartRequest {
  if (controls.range === "live") {
    // Live reads a bounded tape. Its time window advances locally.
    return { interval: "1s", limit: LIVE_CHART_SPAN_MS / 1_000 + 1, capped: false };
  }
  const span = RANGE_MS[controls.range];
  if (span === null) return { interval: controls.interval, limit: CANDLE_PAGE.max, capped: true };
  const ms = candleIntervalMs(controls.interval);
  const from = candleBucketStart(controls.interval, now - span);
  const buckets = Math.floor((now - from) / ms) + 1;
  return { interval: controls.interval, from, limit: Math.min(CANDLE_PAGE.max, buckets), capped: buckets > CANDLE_PAGE.max };
}

/** Whether a page may leave older candles of its range unread: its read was capped at one page, and the page is full. */
export function pageTruncated(page: ChartCandlePage, request: ChartRequest): boolean {
  return page.truncated ?? (request.capped && request.limit !== undefined && page.candles.length >= request.limit);
}

/** The opening belongs to the first curve candle only when the query covers the launch. */
export function chartOpening(
  page: ChartCandlePage,
  request: ChartRequest,
  opening: Readonly<{ timestampMs: number; price: string }> | undefined,
) {
  const first = page.candles[0];
  if (!opening || !first || page.source !== "curve" || pageTruncated(page, request)) return undefined;
  const launchBucket = candleBucketStart(page.interval, opening.timestampMs);
  return (request.from === undefined || launchBucket >= request.from) && first.bucketStart >= launchBucket
    ? opening
    : undefined;
}

/** Intervals without trades between two candles of one source: `[from, to)`, `intervals` buckets long. */
export type CandleGap = Readonly<{ from: number; to: number; intervals: number }>;

/** A page's missing intervals between its candles. They are absent data, never a candle or a price. */
export function candleGaps(page: ChartCandlePage): CandleGap[] {
  const ms = candleIntervalMs(page.interval);
  return page.candles.slice(1).flatMap((candle, index) => {
    const from = page.candles[index].bucketStart + ms;
    return candle.bucketStart > from ? [{ from, to: candle.bucketStart, intervals: (candle.bucketStart - from) / ms }] : [];
  });
}

/**
 * The chart can render venue candles whose read only supplies total trade counts. `lastTrade` is the trade the candle
 * closed at, when it came live. `unseen`: some of its trades were never here, so only its close is known. `breaks`: a trade
 * without a known price came after its close, so the next candle does not start from it. `traded`: what its trades reached,
 * when only the open it took from the candle before is beyond them.
 */
export type ChartCandle = Pick<Candle, "bucketStart" | "open" | "high" | "low" | "close" | "volumeQuote" | "trades"> &
  Partial<Pick<Candle, "buys" | "sells" | "volumeUsd" | "volumeMeme">> & Readonly<{ lastTrade?: Pick<PoolTrade, "volumeUsd" | "quoteAmount">; unseen?: true; breaks?: true; traded?: Readonly<{ high: string; low: string }> }>;
export type ChartCandlePage = Omit<PoolCandlePage, "candles" | "venue"> & Readonly<{ venue: string; candles: readonly ChartCandle[]; truncated?: boolean; liveTrades?: readonly PoolTrade[] }>;

/** One source's chart: blast-infra's section, or loading before its first answer. */
export type SourceState = Section<ChartCandlePage> | Readonly<{ state: "loading" }>;

export type ChartState = Readonly<{
  /** The controls these candles were read for (`chartKey`). */
  key: string;
  curve: SourceState;
  /** Null while the launch has no venue source. */
  venue: SourceState | null;
  /** The committed migration the chart is drawn around; null before one. */
  migration: MigrationMarker | null;
}>;

/** The curve and, after migration, the venue section even when its pool cannot be read. */
export function chartSources(state: ChartState): Readonly<{ name: "curve" | "venue"; section: SourceState | null }>[] {
  return [
    { name: "curve", section: state.curve },
    ...(state.migration !== null || state.venue !== null ? [{ name: "venue" as const, section: state.venue }] : []),
  ];
}

/** The latest committed checkpoint of either answered source, including one the viewer hid. */
export function chartLatestTimestamp(state: ChartState): number {
  return Math.max(0, ...[state.curve, state.venue].flatMap((section) =>
    section && (section.state === "available" || section.state === "stale" || section.state === "empty") ? [section.provenance.timestampMs ?? 0] : [],
  ));
}

export const PRICE_HISTORY_UNAVAILABLE = "Price history couldn’t load.";

/** The key of the candles a set of controls reads. */
export function chartKey(controls: ChartControls): string {
  return `${controls.interval}|${controls.range}`;
}

export function initialChart(key: string, venue = false, migration: MigrationMarker | null = null): ChartState {
  return { key, curve: { state: "loading" }, venue: venue ? { state: "loading" } : null, migration };
}

/** The last answer kept through an outage: Stale with its own provenance and the current failure. */
export function retainChartHistory(previous: SourceState | null | undefined, next: Section<ChartCandlePage>): Section<ChartCandlePage> {
  if (next.state !== "unavailable" || !previous || (previous.state !== "available" && previous.state !== "stale")) return next;
  return { state: "stale", data: previous.data, provenance: previous.provenance, reason: next.reason };
}

/** A page bounded by another migration than the committed one is no chart of this launch. */
function onRoute(section: Section<ChartCandlePage>, committed: MigrationMarker | null): Section<ChartCandlePage> {
  if (section.state !== "available" && section.state !== "stale") return section;
  const named = section.data.migration;
  if (!committed || !named || (named.cursor === committed.cursor && named.timestampMs === committed.timestampMs)) return section;
  return { state: "unavailable", reason: "route-mismatch", provenance: section.provenance };
}

/**
 * The chart after one read of its sources for `key`. Each source settles on
 * its own. A read for other controls than the chart's (`state.key`, which a
 * controls change resets) is dropped, so candles are never shown under
 * controls they were not read for. The marker is the committed migration from
 * the coin summary, else the one the pages name.
 */
export function afterChartRead(
  state: ChartState,
  key: string,
  chart: MigratedChart,
  committed: MigrationMarker | null,
): ChartState {
  if (state.key !== key) return state;
  const migration = committed ?? chart.migration ?? state.migration;
  return {
    key,
    curve: retainChartHistory(state.curve, onRoute(chart.curve, migration)),
    venue: chart.venue === null ? null : retainChartHistory(state.venue, onRoute(chart.venue, migration)),
    migration,
  };
}

/** A streaming recovery settles only its own source and keeps the committed route. */
export function afterChartSourceRead(state: ChartState, key: string, name: "curve" | "venue", next: Section<ChartCandlePage>, committed: MigrationMarker | null): ChartState {
  if (state.key !== key) return state;
  const migration = committed ?? ((next.state === "available" || next.state === "stale") ? next.data.migration : null) ?? state.migration;
  return { ...state, migration, [name]: retainChartHistory(state[name], onRoute(next, migration)) };
}

type TradedPrices<Price> = Readonly<{ open: Price; high: Price; low: Price; close: Price; traded?: Readonly<{ high: Price; low: Price }> }>;

/** Whether a candle that traded is known to have a trade at `price`, one of its ends. An end at its open can be the last candle's price alone. */
export const tradedAtPrice = <Price extends string | number>({ traded, open, high, low, close }: TradedPrices<Price>, price: Price): boolean =>
  traded ? traded.high === price || traded.low === price : close === price || (price !== open && (high === price || low === price));
