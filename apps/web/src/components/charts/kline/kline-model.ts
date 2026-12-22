import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import type { ChartCandle } from "#web/components/launchpad/chart/chart-model.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { poolPrices } from "../candle-data.ts";
import { chartNumber } from "../chart-price.ts";
import { barRates, tradedRate } from "./bar-rates.ts";

/** One KLineCharts bar: a bucket's start (ms), its prices in the shown unit, its quote volume and, from history, its `tradedRate`. */
export type Bar = Readonly<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number; rate?: number }>;

function displayBucket(start: number, source: CandleInterval, interval?: CandleInterval) {
  return interval && interval !== source ? candleBucketStart(interval, start) : start;
}

/**
 * Bars in the quote coin, drawn in dollars. Each uses the quote coin's price of its own time, so an old bar keeps the
 * value it traded at and a day the quote coin moved shows in the coin's dollar price.
 *
 * `now` is what one quote coin is worth on this scale today: its USD price, times `coins` when the scale is a market
 * cap. The last bar that traded and those after it use it, so the chart ends on the page's own figure. A bar that
 * opened at the last close opens at that close's dollar value, so its colour is the dollar move.
 */
export function dollarBars(bars: readonly Bar[], now: number, coins: number | null): readonly Bar[] {
  const rates = coins ? barRates(bars) : [];
  const last = bars.findLastIndex((bar) => bar.volume > 0);
  const drawn: Bar[] = [];
  for (const [index, bar] of bars.entries()) {
    const rate = index < last ? rates[index] : undefined;
    const own = coins && rate ? rate * coins : now;
    const { timestamp, volume } = bar;
    const value = bar.close * own;
    if (volume === 0) {
      drawn.push(flatBar(timestamp, value));
      continue;
    }
    // A carried open is no trade of this bar. A high or low that only the open reached is worth what the open is.
    const carried = index > 0 && bar.open === bars[index - 1]!.close ? drawn[index - 1]!.close : null;
    const worth = (price: number) => carried !== null && price === bar.open ? carried : price * own;
    const open = worth(bar.open);
    // Rates divided out of volumes differ in their last digits. That is not a move.
    const close = Math.abs(value - open) < open * 1e-9 ? open : value;
    drawn.push({ timestamp, open, high: Math.max(worth(bar.high), open, close), low: Math.min(worth(bar.low), open, close), close, volume });
  }
  return drawn;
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

/** Bars in the quote coin. Stream updates retain closed candles by reference. Never share converted
 * values across intervals. Old pages can be collected immediately. */
export function barReader(memeDecimals: number | null, quoteDecimals: number | null, interval?: CandleInterval) {
  const cache = new WeakMap<ChartCandle, Bar>();
  const { price } = poolPrices(memeDecimals, quoteDecimals);
  const volume = (atoms: bigint) => Number(shiftDecimal(atoms.toString(), -(quoteDecimals ?? 0)));
  function convert(candle: ChartCandle, source: CandleInterval) {
    const saved = cache.get(candle);
    if (saved) return saved;
    const rate = tradedRate(candle, quoteDecimals ?? 0);
    const bar = {
      // Merge consecutive buckets in source order. Curve precedes venue in the migration bucket.
      timestamp: displayBucket(candle.bucketStart, source, interval),
      open: Number(price(candle.open)),
      high: Number(price(candle.high)),
      low: Number(price(candle.low)),
      close: Number(price(candle.close)),
      volume: volume(candle.volumeQuote),
      ...(rate && { rate }),
    };
    cache.set(candle, bar);
    return bar;
  }
  return (sources: readonly DrawnSeries[]) => combineBars(sources, convert, price);
}

function combineBars(sources: readonly DrawnSeries[], convert: (candle: ChartCandle, source: CandleInterval) => Bar, price: (value: string) => string) {
  const byStart = new Map<number, Bar>();
  for (const { page, carriedClose } of sources) {
    const first = page.candles[0]?.bucketStart ?? Infinity;
    if (carriedClose && carriedClose.timestampMs < first) {
      const close = Number(price(carriedClose.price));
      const bar = { timestamp: carriedClose.timestampMs, open: close, high: close, low: close, close, volume: 0 };
      const held = byStart.get(bar.timestamp);
      byStart.set(bar.timestamp, held ? joinBars(held, bar) : bar);
    }
  }
  for (const { page } of sources) for (const candle of page.candles) {
    const bar = convert(candle, page.interval);
    const held = byStart.get(bar.timestamp);
    byStart.set(bar.timestamp, held ? joinBars(held, bar) : bar);
  }
  return [...byStart.values()].sort((a, b) => a.timestamp - b.timestamp);
}

/** The chart fills at most this many of the newest buckets; older quiet buckets stay out. */
export const MAX_FILLED_BARS = 2_000;

function flatBar(timestamp: number, close: number): Bar {
  return { timestamp, open: close, high: close, low: close, close, volume: 0 };
}

/**
 * Explicit Live mode uses a continuous wall-clock series: each bar
 * snaps to its bucket and opens at the previous close (its range widened to match), and
 * a bucket without trades becomes a flat bar at the previous close with no volume, up to
 * the bucket holding `nowMs`. Only the newest `cap` buckets are filled, so a long quiet
 * history stays light; the time axis then keeps its pace on a quiet coin.
 */
export function fillGaps(bars: readonly Bar[], interval: CandleInterval, nowMs: number, cap = MAX_FILLED_BARS): readonly Bar[] {
  if (!bars.length) return bars;
  const step = candleIntervalMs(interval);
  const end = Math.max(candleBucketStart(interval, nowMs), candleBucketStart(interval, bars.at(-1)!.timestamp));
  const from = end - (cap - 1) * step;
  const filled: Bar[] = [];
  for (const bar of bars) {
    const at = candleBucketStart(interval, bar.timestamp);
    const previous = filled.at(-1);
    if (previous && at <= previous.timestamp) {
      filled[filled.length - 1] = joinBars(previous, bar);
      continue;
    }
    if (previous) for (let next = Math.max(previous.timestamp + step, from); next < at; next += step) filled.push(flatBar(next, previous.close));
    const open = previous ? previous.close : bar.open;
    filled.push({ ...bar, timestamp: at, open, high: Math.max(bar.high, open), low: Math.min(bar.low, open) });
  }
  const last = filled.at(-1)!;
  for (let next = Math.max(last.timestamp + step, from); next <= end; next += step) filled.push(flatBar(next, last.close));
  return filled;
}

function joinBars(earlier: Bar, later: Bar): Bar {
  const volume = earlier.volume + later.volume;
  const rate = earlier.rate && later.rate ? (earlier.rate * earlier.volume + later.rate * later.volume) / volume : earlier.rate ?? later.rate;
  return {
    timestamp: earlier.timestamp,
    open: earlier.open,
    high: Math.max(earlier.high, later.high),
    low: Math.min(earlier.low, later.low),
    close: later.close,
    volume,
    ...(rate && { rate }),
  };
}

/**
 * Decimals that keep four significant digits of the smallest price shown, from 2 (a
 * dollar coin) to 16 (a coin at 1e-12). The axis folds the leading zeros (0.0₉1234).
 */
export function pricePrecision(bars: readonly Bar[], floor = 2): number {
  let smallest = Infinity;
  for (const bar of bars) if (bar.low > 0 && bar.low < smallest) smallest = bar.low;
  if (!Number.isFinite(smallest)) return floor;
  return Math.min(16, Math.max(floor, 3 - Math.floor(Math.log10(smallest))));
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

/** Axis ticks, short as {@link capLabels}; ticks too close for six short places read in full: 1,250,000.2. */
export function capTickLabels(values: readonly number[]): string[] {
  const texts = capLabels(values, 2);
  const blurred = values.some((value, i) => values.some((other, j) => value !== other && texts[i] === texts[j]));
  return blurred ? values.map((value) => FULL_CAP.format(value)) : texts;
}


/**
 * How the chart moves from `shown` to `next` without losing the viewer's zoom and scroll:
 * `update` when only the newest bars changed or were added (each is pushed in order; a
 * rolling window that dropped its oldest bars keeps them on screen), `reset` when history
 * itself changed (another interval, another unit, or an older bar the server filled in).
 */
export function barChanges(shown: readonly Bar[], next: readonly Bar[]): Readonly<{ kind: "reset" }> | Readonly<{ kind: "update"; bars: readonly Bar[]; kept: readonly Bar[] }> {
  const offset = next.length ? shown.findIndex((bar) => bar.timestamp === next[0]!.timestamp) : -1;
  if (offset < 0) return { kind: "reset" };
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
  return a.timestamp === b.timestamp && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume;
}

/**
 * The open bar after one trade at `price` (shown unit) and `volume` (quote), built in the
 * browser: the trade's bucket extends the newest bar, or opens a new one at the previous
 * close. A trade older than the newest bar is already in history and changes nothing.
 */
export function foldTrade(bars: readonly Bar[], interval: CandleInterval, timestampMs: number, price: number, volume: number): Bar | null {
  if (!(price > 0)) return null;
  const start = candleBucketStart(interval, timestampMs);
  const last = bars.at(-1);
  if (last && start < last.timestamp) return null;
  if (last && start === last.timestamp)
    return { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price, volume: last.volume + volume };
  const open = last?.close ?? price;
  return { timestamp: start, open, high: Math.max(open, price), low: Math.min(open, price), close: price, volume };
}

/** History with every live trade it has not seen yet folded in, oldest trade first. */
export function foldTrades(history: readonly Bar[], interval: CandleInterval, trades: ReadonlyArray<Readonly<{ timestampMs: number; price: number; volume: number }>>): readonly Bar[] {
  if (!trades.length) return history;
  const bars = [...history];
  for (const trade of [...trades].sort((a, b) => a.timestampMs - b.timestampMs)) {
    const open = foldTrade(bars, interval, trade.timestampMs, trade.price, trade.volume);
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
  "YYYY-MM-DD HH:mm": { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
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

/** The price axis spans at least this share of the price in view, so a flat line reads as flat. */
export const MIN_AXIS_SHARE = .02;

type AxisSpan = Readonly<{ from: number; to: number; range: number; realFrom: number; realTo: number; realRange: number; displayFrom: number; displayTo: number; displayRange: number }>;

/**
 * The price axis over `range`, widened about its middle to `MIN_AXIS_SHARE` of the price when the prices in view
 * barely move: one flat bar at $10.97K reads $10.9K to $11.1K, not $10.970K to $10.979K. The bars keep their values.
 * The axis has no value transform, so its real and display values are its values.
 */
export function steadyAxisRange<T extends AxisSpan>(range: T): T {
  const middle = (range.from + range.to) / 2;
  const least = Math.abs(middle) * MIN_AXIS_SHARE;
  if (!(least > 0) || range.range >= least) return range;
  const from = middle - least / 2, to = middle + least / 2;
  return { ...range, from, to, range: least, realFrom: from, realTo: to, realRange: least, displayFrom: from, displayTo: to, displayRange: least };
}

/** Bars may widen to this px when few, so a coin only hours old still spreads across the plot. */
const FEW_BARS_SPACE = 64;

/**
 * Bar spacing and right offset (px) that show `count` bars in a `plot` px wide price pane. Many bars fill it, newest
 * at the right with 12 px to spare. Phone and four-hour overviews can fit at 2 px per bar. Beyond that, start at 4 px on phones and 5 px on wider plots;
 * older bars remain available by scrolling or zooming out. A few bars widen up to
 * `FEW_BARS_SPACE` and sit in the middle, so two weekly candles do not hide against the axis.
 */
export function barFit(plot: number, count: number, fourHour = false): Readonly<{ space: number; offset: number }> {
  const dense = plot <= 500 || fourHour;
  const minimum = dense && count * 2 <= plot - 12 ? 2 : plot <= 500 ? 4 : 5;
  const space = Math.max(minimum, Math.min(12, (plot - 12) / count));
  if (space < 12) return { space, offset: 12 };
  const wide = Math.min(FEW_BARS_SPACE, (plot - 12) / count);
  return { space: wide, offset: Math.max(12, (plot - wide * count) / 2) };
}

/** Keep the usual 12 px on each side unless the four-hour overview needs
 * the smaller gutters budgeted by overviewInterval (72 px axis plus 12 px total). */
export function chartBarFit(width: number, scale: number, count: number, period?: Readonly<{ type: string; span: number }> | null) {
  const fourHour = period?.type === "hour" && period.span === 4;
  const plot = width - scale;
  // Wide price labels can exceed the 72 px estimate. Spend a fraction of
  // a pixel per bar before letting a selected overview lose half its history.
  if (fourHour && count * 2 <= width - 84 && plot - count * 2 < 24) {
    const space = Math.min(2, (plot - 12) / count);
    if (space >= 1.5) return { space, offset: (plot - space * count) / 2 };
  }
  return barFit(plot - 12, count, fourHour);
}

/** Show the last trade when the normal window would contain only inactive buckets. */
export function initialBarEnd(bars: readonly Readonly<{ volume?: number }>[], capacity: number): number {
  const end = bars.length - 1;
  const lastTrade = bars.findLastIndex((bar) => (bar.volume ?? 0) > 0);
  if (lastTrade < 0 || lastTrade >= bars.length - capacity) return end;
  return Math.min(end, lastTrade + Math.max(1, Math.floor(capacity / 4)));
}

/** The current-price tag's height on the price axis, px, with a little room either side. */
export const PRICE_TAG_PX = 18;

/**
 * Which high and low marks to draw over the `visible` bars, as the price axis places them (`y`, px). One flat price
 * needs neither (each would print the same figure); a mark within a price tag's height of the tag on the latest
 * close would sit under it.
 */
/**
 * Where the current-price tag is drawn on a price axis `height` px tall, from its unclamped `coord`: KLineCharts keeps
 * the tag between 5% and 98% of the axis (`YAxisImp.convertToNicePixel`), so a close outside the bars in view sits at an edge.
 */
export function drawnTag(coord: number, height: number): number {
  return Math.round(Math.max(height * 0.05, Math.min(coord, height * 0.98)));
}

export function priceMarks(visible: readonly Bar[], close: number | null, y: (value: number) => number | null, height: number, summaryWithMarkers = false): Readonly<{ high: boolean; low: boolean }> {
  // Trader stacks can cover a neighbouring candle's annotation too. Keep
  // both values in the summary and leave the plot to the markers in that case.
  if (summaryWithMarkers || !visible.length) return { high: false, low: false };
  let high = -Infinity, low = Infinity;
  for (const bar of visible) {
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
  }
  if (high - low < Math.abs(high + low) / 2 * MIN_AXIS_SHARE) return { high: false, low: false };
  const at = close === null ? null : y(close);
  const tag = at === null ? null : drawnTag(at, height);
  const near = (value: number) => {
    const at = y(value);
    return tag !== null && at !== null && Math.abs(at - tag) < PRICE_TAG_PX;
  };
  return { high: !near(high), low: !near(low) };
}

/** The axis ticks the current-price tag at `value` covers, by index: placed between the first and last tick, then where it is drawn. */
export function ticksUnderTag(ticks: readonly Readonly<{ coord: number; value: number | string }>[], value: number | null, height: number): number[] {
  const first = ticks[0], last = ticks.at(-1);
  if (value === null || !first || !last || Number(first.value) === Number(last.value)) return [];
  const coord = drawnTag(first.coord + (value - Number(first.value)) * (last.coord - first.coord) / (Number(last.value) - Number(first.value)), height);
  return ticks.flatMap((tick, index) => Math.abs(tick.coord - coord) < PRICE_TAG_PX ? [index] : []);
}

/** Keep the grid in the space reserved for volume and overlays. Prices cannot be negative. */
export function blankTicks<T extends Readonly<{ text: string; value: number | string }>>(ticks: readonly T[], covered: readonly number[]): T[] {
  const blank = new Set(covered);
  return ticks.map((tick, index) => blank.has(index) || Number(tick.value) < 0 ? { ...tick, text: "" } : tick);
}

/**
 * How a bar is coloured. A bar with no volume is a held bucket carrying the last price, never a trade: it is drawn
 * faint. A traded bar is up or down on its own open, or flat when it closed where it opened.
 */
export function barTone(bar: Readonly<{ open: number; close: number; volume?: number }> | null): "up" | "down" | "flat" | "held" {
  if (!bar || !bar.volume) return "held";
  if (bar.close > bar.open) return "up";
  if (bar.close < bar.open) return "down";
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
