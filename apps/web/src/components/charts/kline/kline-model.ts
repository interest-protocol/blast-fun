import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { chartNumber } from "../chart-price.ts";
import { barReader, connects, dollarBars, flatBar, insideOf, joinBars, tradedSpan, type Bar } from "./candle-bars.ts";

export type { Bar } from "./candle-bars.ts";

/**
 * Display only. The optional seed is the preceding plotted candle when replacing or appending live bars. The candle at
 * `migration` can hold trades of both the curve and the pool, so it is not averaged and nothing is averaged from it.
 */
export function heikinAshi(bars: readonly Bar[], migration?: number, seed?: Bar): readonly Bar[] {
  let prior = seed;
  return bars.map(({ traded, ...bar }) => {
    if (bar.unseen || !bar.volume || bar.timestamp === migration) {
      prior = undefined;
      return traded ? { ...bar, traded } : bar;
    }
    const base = prior?.volume && !prior.unseen && prior.timestamp !== migration && connects(prior, bar) ? prior : bar;
    const open = (base.open + base.close) / 2;
    const close = (bar.open + bar.high + bar.low + bar.close) / 4;
    prior = { ...bar, open, close, high: Math.max(bar.high, open, close), low: Math.min(bar.low, open, close) };
    return prior;
  });
}

/**
 * Every source's candles as one series, oldest first, priced per whole token in the shown
 * unit (USD when `quoteUsd` is known). A bucket both sources hold (the migration bucket)
 * becomes one bar: the curve's open, the venue's close, the wider range, both volumes.
 * Live carries the last close from before its window as a flat bar at the window start,
 * so a quiet coin still shows its price.
 */
export function klineBars(sources: readonly DrawnSeries[], memeDecimals: number | null, quoteDecimals: number | null, quoteUsd: string | null, interval?: CandleInterval): readonly Bar[] {
  const bars = barReader(memeDecimals, quoteDecimals, interval)(sources);
  return quoteUsd ? dollarBars(bars, Number(quoteUsd), 1) : bars;
}

/** One slot per observed second. Preserve actual timestamps, even across a long pause. */
export function liveBars(bars: readonly Bar[]): readonly Bar[] {
  const traded: Bar[] = [];
  for (const bar of bars) {
    const at = candleBucketStart("1s", bar.timestamp);
    const previous = traded.at(-1);
    if (previous && at <= previous.timestamp) {
      traded[traded.length - 1] = joinBars(previous, bar);
      continue;
    }
    // Only a close is known of an `unseen` bar: it takes no open from before it.
    const open = previous && !bar.unseen && connects(previous, bar) ? previous.close : bar.open;
    const span = { high: Math.max(bar.high, open), low: Math.min(bar.low, open) };
    traded.push({ ...bar, timestamp: at, open, ...span, ...(bar.volume > 0 && insideOf(span, tradedSpan(bar))) });
  }
  return traded;
}

/**
 * Decimals for the smallest price shown. Seconds charts keep a fifth significant
 * digit so the price tag can distinguish small moves without changing width on each trade.
 */
export function pricePrecision(bars: readonly Bar[], floor = 2, significantDigits = 4): number {
  let smallest = Infinity;
  for (const bar of bars) if (bar.low > 0 && bar.low < smallest) smallest = bar.low;
  if (!Number.isFinite(smallest)) return floor;
  return Math.min(16, Math.max(floor, significantDigits - 1 - Math.floor(Math.log10(smallest))));
}

/** A market cap, short: 84.2K, 1.25M; under a thousand, whole dollars. */
export function capText(value: number, places = 1): string {
  return compact(value, Math.abs(value) < 1_000 ? 0 : places);
}

const FULL_CAP = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

function compact(value: number, places: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: places }).format(value);
}

/**
 * Market caps shown together (a candle's open to close), short: `from` places, or more until every two values that
 * read apart at six places read apart here, as near $1.25M or under $1,000. A dust-sized gap that six places cannot
 * show adds no places.
 */
export function capLabels(values: readonly number[], from: number): string[] {
  const finest = values.map((value) => compact(value, 6));
  for (let places = from; places < 6; places++) {
    const texts = values.map((value) => compact(value, places));
    if (finest.every((text, i) => finest.every((other, j) => text === other || texts[i] !== texts[j]))) return texts;
  }
  return finest;
}

/** The most decimals among these market caps as written: 4 in "1.2298K", 0 in "84K". */
export const capDecimals = (texts: readonly string[]) => Math.max(0, ...texts.map((text) => /\.(\d+)/.exec(text)?.[1]!.length ?? 0));

/** Axis ticks, short as {@link capLabels}; ticks too close for six short places read in full: 1,250,000.2. */
export function capTickLabels(values: readonly number[]): string[] {
  const texts = capLabels(values, 2);
  const blurred = values.some((value, i) => values.some((other, j) => value !== other && texts[i] === texts[j]));
  return blurred ? values.map((value) => FULL_CAP.format(value)) : texts;
}


/** Bars that left the series and may still stand on the plot. Past this it is drawn again from the series, once. */
const PASSED_BARS = 900;
/** The same while the viewer looks at older ones: a chart left there for hours keeps its place this long, and not every bar since. */
export const INSPECTED_BARS = 5_000;

/**
 * How the chart moves from `shown` to `next` without losing the viewer's zoom and scroll:
 * `update` when only the newest bars changed or were added (each is pushed in order; a
 * rolling window that dropped its oldest bars keeps them on screen, up to `PASSED_BARS`, or `INSPECTED_BARS`), `reset` when history
 * itself changed (another interval, another unit, or an older bar the server filled in).
 */
export function barChanges(shown: readonly Bar[], next: readonly Bar[], inspecting = false): Readonly<{ kind: "reset" }> | Readonly<{ kind: "update"; bars: readonly Bar[]; kept: readonly Bar[] }> {
  const offset = next.length ? shown.findIndex((bar) => bar.timestamp === next[0]!.timestamp) : -1;
  // Compact on the first update back at Latest. During inspection the anchor can be in the expired prefix.
  if (offset < 0 || offset > (inspecting ? INSPECTED_BARS : PASSED_BARS)) return { kind: "reset" };
  const overlap = shown.length - offset;
  if (next.length < overlap) return { kind: "reset" };
  for (let index = 0; index < overlap - 1; index++) {
    const before = shown[offset + index]!;
    // An older bar can't be redrawn in place, so any change to it reloads the plot.
    if (!sameBar(before, next[index]!)) return { kind: "reset" };
  }
  if (next[overlap - 1]!.timestamp !== shown.at(-1)!.timestamp) return { kind: "reset" };
  const bars = sameBar(shown.at(-1)!, next[overlap - 1]!) ? next.slice(overlap) : next.slice(overlap - 1);
  return { kind: "update", bars, kept: [...shown.slice(0, offset), ...next] };
}

function sameBar(a: Bar, b: Bar): boolean {
  return a.unseen === b.unseen && a.breaks === b.breaks && a.starts === b.starts && a.timestamp === b.timestamp && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume && a.turnover === b.turnover && a.traded?.high === b.traded?.high && a.traded?.low === b.traded?.low && sameCount(a.bought, b.bought);
}

/** Coins summed here trade by trade differ from the server's sum in their last digits. That redraws nothing. */
function sameCount(a = 0, b = 0): boolean {
  return Math.abs(a - b) <= b * 1e-9;
}

/** A live trade in the quote coin, with the coin's USD rate as it arrived when that was known. Null: its price is not known. */
export type FoldedTrade = Readonly<{ timestampMs: number; price: number | null; volume: number; bought?: number; rate?: number }>;

/**
 * The open bar after one trade, built in the browser: the trade's bucket extends the newest
 * bar, or opens a new one at the previous close, unless that one does not connect to it. A trade older than the newest bar is
 * already in history and changes nothing.
 */
export function foldTrade(bars: readonly Bar[], interval: CandleInterval, { timestampMs, price, volume, bought, rate }: FoldedTrade): Bar | null {
  if (price !== null && !(price > 0)) return null;
  const start = candleBucketStart(interval, timestampMs);
  const last = bars.at(-1);
  if (last && start < last.timestamp) return null;
  if (price === null) return last ? { ...last, breaks: true } : null;
  const told = { ...(bought !== undefined && { bought }), ...(rate && { rate, trades: 1, closing: rate }) };
  if (last && start === last.timestamp) return joinBars(last, { ...flatBar(start, price), volume, ...told });
  const open = last && !last.breaks ? last.close : price;
  const span = { high: Math.max(open, price), low: Math.min(open, price) };
  return { timestamp: start, open, ...span, close: price, volume, ...insideOf(span, { high: price, low: price }), ...told };
}

/** History with every live trade it has not seen yet folded in, oldest trade first. */
export function foldTrades(history: readonly Bar[], interval: CandleInterval, trades: readonly FoldedTrade[]): readonly Bar[] {
  if (!trades.length) return history;
  const bars = [...history];
  for (const trade of [...trades].sort((a, b) => a.timestampMs - b.timestampMs)) {
    const open = foldTrade(bars, interval, trade);
    if (!open) continue;
    if (bars.at(-1)?.timestamp === open.timestamp) bars[bars.length - 1] = open;
    else bars.push(open);
  }
  return bars;
}

/**
 * Pane heights in px. A desktop chart has the price pane and under it the volume pane with its
 * 1 px separator. A phone has no volume pane (`pane: 0`): volume is faint bars on the price pane's
 * floor (`FLOOR_VOLUME_SHARE`), so the price pane takes the whole plot over the time axis.
 */
export const PANE_LAYOUT = { phone: { price: 403, pane: 0 }, floor: { price: 391, pane: 0 }, desktop: { price: 290, pane: 100 } } as const;
const TIME_AXIS = 25;
/** The share of a phone's price pane, from its floor, that the volume bars may reach. */
export const FLOOR_VOLUME_SHARE = .15;

/** A floor volume bar's px: its share of the tallest bar in view, of `band`; at least 1 px when it traded, none when not. */
export function floorBarHeight(volume: number | undefined, tallest: number, band: number): number {
  if (!volume || !(tallest > 0)) return 0;
  return Math.max(1, band * Math.min(volume, tallest) / tallest);
}

/** The plot's height in px: price pane, volume pane with its separator (none on a phone), time axis. */
export function plotHeightFor(floorVolume: boolean, phone = floorVolume): number {
  const layout = floorVolume ? (phone ? PANE_LAYOUT.phone : PANE_LAYOUT.floor) : PANE_LAYOUT.desktop;
  return layout.price + (layout.pane ? layout.pane + 1 : 0) + TIME_AXIS;
}

/**
 * A price as the readout writes it. Four or more zeros after the point are counted, not
 * written: 0.0000812 is `{ zeros: 4, rest: "812" }`, shown as 0.0₄812.
 */
export function priceParts(value: number, precision: number): Readonly<{ text: string; zeros?: number; rest?: string }> {
  const text = value.toFixed(precision);
  const folded = /^0\.(0{4,})(\d+)$/.exec(text);
  return folded ? { text, zeros: folded[1]!.length, rest: folded[2]! } : { text };
}

/** Volume in the quote coin: 0 when quiet, three significant digits under one (zeros folded), compact above. */
export function volumeText(volume: number): string {
  if (!(volume > 0)) return "0";
  if (volume < 1) return chartNumber(volume, 3);
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: volume < 1_000 ? 2 : 1 }).format(volume);
}

/** The library's date templates, read as the viewer's own short dates: "Nov 26" on the axis, "Wed, Nov 26, 14:30" under the crosshair. */
const CHART_DATE_OPTIONS: Readonly<Record<string, Intl.DateTimeFormatOptions>> = {
  YYYY: { year: "numeric" },
  "YYYY-MM": { month: "short", year: "numeric" },
  "MM-DD": { month: "short", day: "numeric" },
  "YYYY-MM-DD": { month: "short", day: "numeric", year: "numeric" },
  "HH:mm": { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  "HH:mm:ss": { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
  "MM-DD HH:mm": { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  "MM-DD HH:mm:ss": { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
  "YYYY-MM-DD HH:mm": { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  "YYYY-MM-DD HH:mm:ss": { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
};
const chartDateFormats = new Map<string, Intl.DateTimeFormat>();

export function chartDate(timestamp: number, template: string, timeZone?: string): string {
  const key = `${template}|${timeZone ?? ""}`;
  let format = chartDateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(undefined, { ...(CHART_DATE_OPTIONS[template] ?? CHART_DATE_OPTIONS["YYYY-MM-DD HH:mm"]), timeZone });
    chartDateFormats.set(key, format);
  }
  return format.format(timestamp);
}

/** Axis labels whose text would run past either edge of the plot; the library centres each on its bar and lets the edge cut it. */
export function ticksInside<T extends { coord: number; text: string | number }>(ticks: readonly T[], width: number, charWidth = 6.5): T[] {
  return ticks.filter(({ coord, text }) => {
    const half = (String(text).length * charWidth) / 2;
    return coord - half >= 0 && coord + half <= width;
  });
}

/** Slide the graduation label along the axis only while it can still touch its line.
 * If a timestamp takes that space, keep the line and leave the timestamp readable. */
export function graduationLabelX(x: number, width: number, ticks: readonly { coord: number; text: string | number }[]): number | null {
  const half = 32; // 11px text with 4px padding on either side
  const clearances = ticks.map(({ coord, text }) => ({ coord, gap: half + String(text).length * 3.5 + 4 }));
  const edges = clearances.flatMap(({ coord, gap }) => [coord - gap, coord + gap]);
  const candidates = [x, half, width - half, ...edges].sort((a, b) => Math.abs(a - x) - Math.abs(b - x));
  return candidates.find(at => at >= half && at <= width - half && Math.abs(at - x) <= half
    && clearances.every(({ coord, gap }) => Math.abs(at - coord) >= gap)) ?? null;
}

/** The word of a trade the viewer pressed. It is what they asked for, so it covers a timestamp that leaves it no room. */
export function momentLabelX(x: number, width: number, ticks: readonly { coord: number; text: string | number }[]): number {
  const half = 16; // "Sell" at 11px with 4px padding on either side
  return graduationLabelX(x, width, ticks) ?? Math.min(Math.max(x, half), width - half);
}

/** High and low marks need a move of at least this share of the price. */
const MARKED_SHARE = .02;
/** The price axis spans at least this share of the price in view, so a flat line reads as flat and a real move fills the plot. */
export const MIN_AXIS_SHARE = .005;
/** Fit a five basis point move on seconds charts before reserving room for trader markers. */
export const LIVE_AXIS_SHARE = .0005;

type AxisSpan = Readonly<{ from: number; to: number; range: number; realFrom: number; realTo: number; realRange: number; displayFrom: number; displayTo: number; displayRange: number }>;

/**
 * The price axis over `range`, widened about its middle to `share` of the price when the prices in view
 * barely move: one flat bar at $10.97K reads $10.94K to $11K, not $10.970K to $10.979K. The bars keep their values.
 * The axis has no value transform, so its real and display values are its values.
 */
export function steadyAxisRange<T extends AxisSpan>(range: T, share = MIN_AXIS_SHARE): T {
  const middle = (range.from + range.to) / 2;
  const least = Math.abs(middle) * share;
  return !(least > 0) || range.range >= least ? range : spanFrom(range, middle - least / 2, middle + least / 2);
}

function spanFrom<T extends AxisSpan>(axis: T, from: number, to: number): T {
  const range = to - from;
  return { ...axis, from, to, range, realFrom: from, realTo: to, realRange: range, displayFrom: from, displayTo: to, displayRange: range };
}

/** The price axis over `range`, widened to hold the price now when no bar in view reaches it. */
export function axisWith<T extends AxisSpan>(range: T, now: number | null): T {
  return now === null || onAxis(range, now) ? range : spanFrom(range, Math.min(range.from, now), Math.max(range.to, now));
}

export const onAxis = (range: Pick<AxisSpan, "from" | "to">, value: number) => value >= range.from && value <= range.to;

/**
 * Bars may widen to this px when few, so a coin only hours old still spreads across the plot. KLineCharts takes at most
 * 50 (`barSpaceLimit.max`) and ignores more, which would leave its own 10 px and a young coin's candles in a corner.
 */
export const FEW_BARS_SPACE = 48;

/** Every size opens this close: about 130 candles, or fewer where each would be under 5 px. Older ones are a drag or a zoom away. */
export const OPENING_BARS = 130;
export const OPENING_SPACE = 5;

/**
 * Bar spacing and right offset (px) that show `count` bars in a `plot` px wide price pane: at most `OPENING_BARS`, the
 * newest at the right with 12 px to spare. A few bars widen up to `FEW_BARS_SPACE` and sit in the middle, so two weekly
 * candles do not hide against the axis.
 */
export function barFit(plot: number, count: number): Readonly<{ space: number; offset: number }> {
  const space = Math.min(FEW_BARS_SPACE, Math.max(OPENING_SPACE, (plot - 12) / Math.min(count, OPENING_BARS)));
  return { space, offset: Math.max(12, (plot - space * count) / 2) };
}

/** `barFit` beside a price scale `scale` px wide, with 12 px free on each side. */
export const chartBarFit = (width: number, scale: number, count: number) => barFit(width - scale - 12, count);

/** Show the last trade when the normal window would contain only inactive buckets. */
export function initialBarEnd(bars: readonly Readonly<{ volume?: number }>[], capacity: number): number {
  const end = bars.length - 1;
  const lastTrade = bars.findLastIndex((bar) => (bar.volume ?? 0) > 0);
  if (lastTrade < 0 || lastTrade >= bars.length - capacity) return end;
  return Math.min(end, lastTrade + Math.max(1, Math.floor(capacity / 4)));
}

/** The current-price tag's height on the price axis, px, with a little room either side. */
export const PRICE_TAG_PX = 18;

/** What the library's mark takes over the highest candle, px. */
export const HIGH_MARK_PX = 12;

/**
 * Which high and low marks to draw over the `visible` bars, as the price axis places them (`y`, px). One flat price
 * needs neither (each would print the same figure); a mark within a price tag's height of the tag on the latest
 * close would sit under it, and a high mark without `HIGH_MARK_PX` under the `figures` px of prices written over the plot
 * would run through them.
 */
/**
 * Where the current-price tag is drawn on a price axis `height` px tall, from its unclamped `coord`: KLineCharts keeps
 * the tag between 5% and 98% of the axis (`YAxisImp.convertToNicePixel`), so a close outside the bars in view sits at an edge.
 */
export function drawnTag(coord: number, height: number): number {
  return Math.round(Math.max(height * 0.05, Math.min(coord, height * 0.98)));
}

export function priceMarks(visible: readonly Bar[], close: number | null, y: (value: number) => number | null, height: number, summaryWithMarkers = false, figures = 0): Readonly<{ high: boolean; low: boolean }> {
  // Trader stacks can cover a neighbouring candle's annotation too. Keep
  // both values in the summary and leave the plot to the markers in that case.
  if (summaryWithMarkers || !visible.length) return { high: false, low: false };
  let high = -Infinity, low = Infinity;
  for (const bar of visible) {
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
  }
  if (high - low < Math.abs(high + low) / 2 * MARKED_SHARE) return { high: false, low: false };
  const at = close === null ? null : y(close);
  const tag = at === null ? null : drawnTag(at, height);
  const near = (value: number) => {
    const at = y(value);
    return tag !== null && at !== null && Math.abs(at - tag) < PRICE_TAG_PX;
  };
  // The library marks the bars' own extremes, so one that only a joined open reached goes unmarked.
  const spans = visible.filter(({ volume }) => volume > 0).map(tradedSpan);
  const written = figures > 0 && (y(high) ?? 0) < figures + HIGH_MARK_PX;
  return { high: !written && !near(high) && spans.some((span) => span.high >= high), low: !near(low) && spans.some((span) => span.low <= low) };
}

type AxisTick = Readonly<{ coord: number; value: number | string }>;

/** Where a value stands on the axis its ticks are on, in px; null when they give no scale. */
export function tickScale(ticks: readonly AxisTick[]): ((value: number) => number) | null {
  const first = ticks[0], last = ticks.at(-1);
  if (!first || !last || Number(first.value) === Number(last.value)) return null;
  return (value) => first.coord + (value - Number(first.value)) * (last.coord - first.coord) / (Number(last.value) - Number(first.value));
}

/** The axis ticks a tag at `row` px covers, by index. */
export const ticksUnderRow = (ticks: readonly AxisTick[], row: number): number[] =>
  ticks.flatMap((tick, index) => Math.abs(tick.coord - row) < PRICE_TAG_PX ? [index] : []);

/** The axis ticks the current-price tag at `value` covers, by index: placed between the first and last tick, then where it is drawn. */
export function ticksUnderTag(ticks: readonly AxisTick[], value: number | null, height: number, place = tickScale(ticks)): number[] {
  const at = value === null ? null : place;
  return at === null || value === null ? [] : ticksUnderRow(ticks, drawnTag(at(value), height));
}

/** The axis's numbers, and so the grid's lines: without the `covered` ones, and none under zero, where only volume and overlays stand. */
export function shownTicks<T extends Readonly<{ value: number | string }>>(ticks: readonly T[], covered: readonly number[]): T[] {
  const hidden = new Set(covered);
  return ticks.filter((tick, index) => !hidden.has(index) && Number(tick.value) >= 0);
}

/** Px from one axis number to the next at least. */
const TICK_ROOM = 48;

/** Every second number where the axis is crowded: the even steps, so the same prices stay as the chart moves. */
export function fewerTicks<T extends AxisTick>(ticks: readonly T[]): readonly T[] {
  const [first, second] = ticks;
  if (!first || !second || Math.abs(second.coord - first.coord) >= TICK_ROOM) return ticks;
  const step = Number(second.value) - Number(first.value);
  const even = ticks.filter(({ value }) => Math.round(Number(value) / step) % 2 === 0);
  return even.length > 1 ? even : ticks;
}

/**
 * How a bar is coloured. A bar with no volume is a held bucket carrying the last price, never a trade: it is drawn
 * faint. A traded bar takes its direction from its open, then the prior close when the two prices match.
 */
export function barTone(bar: Readonly<{ open: number; close: number; volume?: number }> | null, previousClose?: number): "up" | "down" | "flat" | "held" {
  if (!bar || !bar.volume) return "held";
  // A single-price bar still has a direction relative to the preceding trade.
  const base = bar.open === bar.close ? previousClose ?? bar.open : bar.open;
  if (bar.close > base) return "up";
  if (bar.close < base) return "down";
  return "flat";
}

/**
 * The y-axis gaps that keep `top` px free above the highest value and `bottom` px free under the
 * lowest in a `height` px pane. KLineCharts adds each gap as a share of the value range, not of
 * the pane, so each is its px over the px left for the range. Capped under 1, since KLineCharts
 * reads a gap of 1 or more as pixels.
 */
export function paneGaps(top: number, bottom: number, height: number): Readonly<{ top: number; bottom: number }> {
  const range = height - top - bottom;
  if (range <= 0) return { top: .99, bottom: .99 };
  return { top: Math.min(.99, top / range), bottom: Math.min(.99, bottom / range) };
}

/** Only narrow a historical view when an earlier peak leaves the recent half under a fifth of the scale. */
export function recentBarCount(bars: readonly Readonly<{ high: number; low: number; volume?: number }>[], capacity: number, now: number | null) {
  const window = bars.slice(-capacity);
  const recent = window.slice(Math.floor(window.length / 2));
  if (recent.filter(bar => (bar.volume ?? 0) > 0).length < 12) return null;
  const high = Math.max(...recent.map(bar => bar.high));
  const low = Math.min(...recent.map(bar => bar.low));
  if (high === low) return null;
  const span = Math.max(high, now ?? high) - Math.min(low, now ?? low);
  return window.some(bar => bar.high - low > 5 * span) ? recent.length : null;
}

export const dailyCandles = (interval: CandleInterval) => interval === "1d" || interval === "1w";

/** Daily and weekly candles start at 00:00 UTC, so their dates read in UTC; shorter ones in the viewer's own zone. */
export function chartZone(interval: CandleInterval) {
  return dailyCandles(interval) ? "UTC" : Intl.DateTimeFormat().resolvedOptions().timeZone;
}
