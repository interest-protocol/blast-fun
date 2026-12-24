import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import type { ChartCandle } from "#web/components/launchpad/chart/chart-model.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { poolPrices } from "../candle-data.ts";

const HOUR_MS = 3_600_000;

/** One KLineCharts bar: a bucket's start (ms), its prices in the shown unit, its quote volume and, when its trades had a dollar price, its `tradedRate` and their count. */
export type Bar = Readonly<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number; rate?: number; trades?: number }>;

function displayBucket(start: number, source: CandleInterval, interval?: CandleInterval) {
  return interval && interval !== source ? candleBucketStart(interval, start) : start;
}

/** Bars in the quote coin. Stream updates retain closed candles by reference. Never share converted
 * values across intervals. Old pages can be collected immediately. */
export function barReader(memeDecimals: number | null, quoteDecimals: number | null, interval?: CandleInterval) {
  const cache = new WeakMap<ChartCandle, Bar>();
  const { price } = poolPrices(memeDecimals, quoteDecimals);
  function convert(candle: ChartCandle, source: CandleInterval) {
    const saved = cache.get(candle);
    if (saved) return saved;
    const volume = Number(shiftDecimal(candle.volumeQuote.toString(), -(quoteDecimals ?? 0)));
    const rate = tradedRate(candle.volumeUsd, volume);
    const bar = {
      // Merge consecutive buckets in source order. Curve precedes venue in the migration bucket.
      timestamp: displayBucket(candle.bucketStart, source, interval),
      open: Number(price(candle.open)),
      high: Number(price(candle.high)),
      low: Number(price(candle.low)),
      close: Number(price(candle.close)),
      volume,
      ...(rate && { rate, trades: candle.trades }),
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

export function flatBar(timestamp: number, close: number): Bar {
  return { timestamp, open: close, high: close, low: close, close, volume: 0 };
}

export function joinBars(earlier: Bar, later: Bar): Bar {
  const volume = earlier.volume + later.volume;
  const rate = earlier.rate && later.rate ? (earlier.rate * earlier.volume + later.rate * later.volume) / volume : earlier.rate ?? later.rate;
  return {
    timestamp: earlier.timestamp,
    open: earlier.open,
    high: Math.max(earlier.high, later.high),
    low: Math.min(earlier.low, later.low),
    close: later.close,
    volume,
    ...(rate && { rate, trades: (earlier.trades ?? 0) + (later.trades ?? 0) }),
  };
}

/** USD per whole quote coin as a candle traded: its dollar volume over its quote volume. Undefined when no trade had a dollar price. */
function tradedRate(volumeUsd: string | null | undefined, volume: number): number | undefined {
  return volumeUsd && volume ? Number(volumeUsd) / volume || undefined : undefined;
}

/** A bar whose rate is under this share of its neighbours' missed the dollars of some trades. A smaller gap can be a real move. */
const WHOLE = .9;

/** The margin keeps a rate on the line the same side of it in any unit. */
function under(rate: number, other: number | undefined): boolean {
  return other !== undefined && rate / other < WHOLE - 1e-9;
}

/**
 * Each bar's own USD per quote coin. The dollars of a trade can be missing, which makes its bar's rate too low, so a bar
 * of several trades well under both its neighbours is left out, as is one beside a bar without any dollars and well under
 * either. Those, and bars without trades, hold the last rate known, so a closed bar keeps its value while the quote coin
 * ticks; bars before the first take the first. Empty when none is known. The newest bar has no bar after it, so the
 * rate `now` stands in for one.
 */
function barRates(bars: readonly Bar[], now?: number): readonly number[] {
  const traded = bars.flatMap(({ volume, rate, trades }, index) => volume > 0 ? [{ index, rate, trades }] : []);
  const priced = traded.flatMap(({ index, rate, trades }, place) => rate ? [{ index, rate, trades, place }] : []);
  const rates = new Map<number, number>();
  priced.forEach(({ index, rate, trades, place }, at) => {
    const before = priced[at - 1];
    const after = priced[at + 1];
    const underBefore = under(rate, before?.rate);
    const underAfter = under(rate, after?.rate);
    const besideUnpriced = place > (before?.place ?? -1) + 1 || (after !== undefined && after.place > place + 1);
    let short = underBefore && underAfter;
    if (besideUnpriced) short = underBefore || underAfter;
    else if (place === traded.length - 1) short = under(rate, now) && (underBefore || !before);
    if (trades === 1 || !short) rates.set(index, rate);
  });
  let held = rates.values().next().value;
  return held === undefined ? [] : bars.map((_, index) => held = rates.get(index) ?? held!);
}

/** Bars in the quote coin at what one quote coin was `worth` as each traded, and what it is worth `closing` each. */
function barsAt(bars: readonly Bar[], worth: readonly number[], closing: readonly number[]): readonly Bar[] {
  const drawn: Bar[] = [];
  for (const [index, bar] of bars.entries()) {
    const { timestamp, volume } = bar;
    const value = bar.close * closing[index]!;
    if (volume === 0) {
      drawn.push(flatBar(timestamp, value));
      continue;
    }
    // A carried open is no trade of this bar. A high or low that only the open reached is worth what the open is.
    const carried = index > 0 && bar.open === bars[index - 1]!.close ? drawn[index - 1]!.close : null;
    const priced = (price: number) => carried !== null && price === bar.open ? carried : price * worth[index]!;
    const open = priced(bar.open);
    // Rates divided out of volumes differ in their last digits. That is not a move.
    const close = Math.abs(value - open) < open * 1e-9 ? open : value;
    drawn.push({ timestamp, open, high: Math.max(priced(bar.high), open, close), low: Math.min(priced(bar.low), open, close), close, volume });
  }
  return drawn;
}

/**
 * Bars in the quote coin, drawn in dollars. Each uses the quote coin's price of its own time, so an old bar keeps the
 * value it traded at and a day the quote coin moved shows in the coin's dollar price.
 *
 * `now` is what one quote coin is worth on this scale today: its USD price, times `coins` when the scale is a market
 * cap. The last bar that traded closes at it, as does every quiet one after, so the chart ends on the page's own figure
 * while a high keeps the value it traded at. A bar that opened at the last close opens at that close's dollar value, so
 * its colour is the dollar move.
 */
export function dollarBars(bars: readonly Bar[], now: number, coins: number | null): readonly Bar[] {
  const rates = coins ? barRates(bars, now / coins) : [];
  const last = bars.findLastIndex((bar) => bar.volume > 0);
  const worth = bars.map((_, index) => coins && rates.length ? rates[index]! * coins : now);
  return barsAt(bars, worth, worth.map((value, index) => index < last ? value : now));
}

/** Whether the first bar opens at a trade. Live's does, as it builds its bars from trades, unless a close is carried into its window. */
export function opensAtTrade(sources: readonly DrawnSeries[]): boolean {
  return sources.every(({ page, carriedClose }) => page.interval === "1s" && !carriedClose);
}

/**
 * Whether a bar's high times its rate is a dollar price somebody paid. A bar has one rate, the average of its trades, and
 * within a longer bar the quote coin moves away from it: a day's high can be over the dollars of its best trade.
 */
export function preciseDollars(interval: CandleInterval): boolean {
  return candleIntervalMs(interval) <= HOUR_MS;
}

/** What each bar traded up to, 0 for a quiet one: see `tradedHigh`. */
function tradedHighs(bars: readonly Bar[], openTraded: boolean): readonly number[] {
  return bars.map(({ open, high, close, volume }, index) => {
    if (volume === 0) return 0;
    const carried = index > 0 ? open === bars[index - 1]!.close : !openTraded;
    return carried && high === open ? close : high;
  });
}

const highestOf = (highs: readonly number[]) => highs.reduce((highest, high) => Math.max(highest, high), 0);

/**
 * The highest the bars traded at, 0 when none traded. An open can be the close before it, carried in from a time when
 * the quote coin had another rate, so a high that is only such an open does not count. Nor does a quiet bar.
 * `openTraded` says the first bar opens at a trade, not at a close from before the range: see `opensAtTrade`.
 */
export function tradedHigh(bars: readonly Bar[], openTraded: boolean): number {
  return highestOf(tradedHighs(bars, openTraded));
}

/**
 * The highest a dollar chart's bars prove, for the high's line: their own highs, or on bars too long to say it
 * (`preciseDollars`) the last trade at the price now. The line itself starts from a nearer read.
 */
export function provenHigh(bars: readonly Bar[], openTraded: boolean, precise: boolean): number {
  return precise ? tradedHigh(bars, openTraded) : bars.findLast((bar) => bar.volume > 0)?.close ?? 0;
}

/**
 * The first bar's rate. No bar comes before it, and maybe none after, to show that some of its trades missed their
 * dollars, so the `average` of a longer time stands in for them, and is the answer when they did.
 */
export function firstRate(bars: readonly Bar[], average: number): number {
  return barRates([{ ...bars[0]!, volume: 1, rate: average, trades: 1 }, ...bars], average)[1]!;
}

/** What the first bar opened at in dollars, at its own time's price. Null when no bar has a dollar price. */
export function dollarOpen(bars: readonly Bar[]): number | null {
  const [rate] = barRates(bars);
  return bars[0] && rate ? bars[0].open * rate : null;
}

/** What each bar traded up to in dollars, at its own time's price. Empty when none has a dollar price. */
export function dollarHighs(bars: readonly Bar[], openTraded: boolean): readonly number[] {
  const rates = barRates(bars);
  return rates.length ? tradedHighs(barsAt(bars, rates, rates), openTraded) : [];
}

/** The highest the bars traded at in dollars, each at its own time's price. Null when none has a dollar price. */
export function dollarHigh(bars: readonly Bar[], openTraded: boolean): number | null {
  const highs = dollarHighs(bars, openTraded);
  return highs.length ? highestOf(highs) : null;
}
