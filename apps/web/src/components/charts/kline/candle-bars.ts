import { isActivityTrade, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import { tradedAtPrice, type ChartCandle } from "#web/components/launchpad/chart/chart-model.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { poolPrices } from "../candle-data.ts";

const HOUR_MS = 3_600_000;

/**
 * One KLineCharts bar: a bucket's start (ms), its prices in the shown unit, its quote volume and, when its trades had a
 * dollar price, its `tradedRate` and their count. `turnover` is a dollar bar's volume in the shown unit, `bought` the coins its trades moved, when the read said. `closing` is the rate its last trade paid, when known. `inherited`
 * marks a dollar bar whose open is the close before it. `unseen`: it traded, and only its close is known.
 * `breaks`: a trade without a known price came after its close. `starts`: the pool's first here after its curve, opening
 * at its own trade. A bar that also holds the curve's trades opens at one of those. `traded`: its trades' own high and
 * low, where only the open it took from the bar before is beyond them.
 */
export type Bar = Readonly<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number; turnover?: number; bought?: number; rate?: number; trades?: number; closing?: number; inherited?: true; unseen?: true; breaks?: true; starts?: true; traded?: PriceSpan }>;

export type PriceSpan = Readonly<{ high: number; low: number }>;

/** The highest and lowest a bar is known to have traded at. A stored bar of several trades does not say when its open was beyond them. */
export const tradedSpan = ({ traded, high, low }: Bar): PriceSpan => traded ?? { high, low };

/** `traded` for a bar drawn from `high` to `low`, when its trades stayed inside that. */
export function insideOf({ high, low }: PriceSpan, traded: PriceSpan): Pick<Bar, "traded"> {
  return traded.high < high || traded.low > low ? { traded: { high: Math.min(high, traded.high), low: Math.max(low, traded.low) } } : {};
}

/** `traded` for a bar whose trades are all known: kept also where one of them was at the open's own price, which its bar cannot tell. */
function toldOf(bar: PriceSpan & Pick<Bar, "open">, traded: PriceSpan): Pick<Bar, "traded"> {
  const atOpen = traded.high > traded.low && (traded.high === bar.open || traded.low === bar.open);
  return atOpen ? { traded } : insideOf(bar, traded);
}

/** Whether `after` starts from `before`. Nothing carries over a trade without a known price, or from the curve into the pool. */
export function connects(before: Pick<Bar, "timestamp" | "breaks">, after: Pick<Bar, "timestamp" | "starts">): boolean {
  return !before.breaks && !after.starts;
}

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
    const volume = quoteCoins(candle.volumeQuote, quoteDecimals);
    const rate = tradedRate(candle.volumeUsd, volume);
    const closing = candle.lastTrade && tradedRate(candle.lastTrade.volumeUsd, quoteCoins(candle.lastTrade.quoteAmount, quoteDecimals));
    const bar = {
      // Merge consecutive buckets in source order. Curve precedes venue in the migration bucket.
      timestamp: displayBucket(candle.bucketStart, source, interval),
      open: Number(price(candle.open)),
      high: Number(price(candle.high)),
      low: Number(price(candle.low)),
      close: Number(price(candle.close)),
      volume,
      ...(candle.volumeMeme !== undefined && memeDecimals !== null && { bought: quoteCoins(candle.volumeMeme, memeDecimals) }),
      ...(rate && { rate, trades: candle.trades }),
      ...(closing && { closing }),
      ...(candle.unseen && { unseen: candle.unseen }),
      ...(candle.breaks && { breaks: candle.breaks }),
    };
    // One trade has one price, whatever its candle opened at.
    const traded = candle.trades === 1 ? { high: bar.close, low: bar.close }
      : candle.traded && { high: Number(price(candle.traded.high)), low: Number(price(candle.traded.low)) };
    const told = traded ? { ...bar, ...toldOf(bar, traded) } : bar;
    cache.set(candle, told);
    return told;
  }
  return (sources: readonly DrawnSeries[]) => combineBars(sources, convert, price);
}

function combineBars(sources: readonly DrawnSeries[], convert: (candle: ChartCandle, source: CandleInterval) => Bar, price: (value: string) => string) {
  const byStart = new Map<number, Bar>();
  const place = (bar: Bar, starts?: boolean) => {
    const held = byStart.get(bar.timestamp);
    const own = starts ? { ...bar, starts: true as const } : bar;
    byStart.set(bar.timestamp, held ? joinBars(held, own) : own);
  };
  const curve = sources.some(({ source }) => source === "curve");
  const carried = ({ page, carriedClose }: DrawnSeries) => carriedClose && carriedClose.timestampMs < (page.candles[0]?.bucketStart ?? Infinity) ? carriedClose : null;
  for (const series of sources) {
    const close = carried(series);
    if (close) place(flatBar(close.timestampMs, Number(price(close.price))), curve && series.source === "venue");
  }
  for (const series of sources) {
    const parts = curve && series.source === "venue" && !carried(series);
    for (const [index, candle] of series.page.candles.entries()) place(convert(candle, series.page.interval), parts && index === 0);
  }
  return [...byStart.values()].sort((a, b) => a.timestamp - b.timestamp);
}

export function flatBar(timestamp: number, close: number): Bar {
  return { timestamp, open: close, high: close, low: close, close, volume: 0 };
}

export function joinBars(earlier: Bar, later: Bar): Bar {
  const breaks = { ...((earlier.breaks || later.breaks) && { breaks: true as const }), ...(earlier.starts && { starts: true as const }) };
  // What one part lacks, the whole lacks.
  if (earlier.unseen || later.unseen) return { ...flatBar(earlier.timestamp, later.close), ...(later.closing && { closing: later.closing }), unseen: true, ...breaks };
  const volume = earlier.volume + later.volume;
  const rate = earlier.rate && later.rate ? (earlier.rate * earlier.volume + later.rate * later.volume) / volume : earlier.rate ?? later.rate;
  const drawn = widest([earlier, later]);
  const parts = [earlier, later].filter((bar) => bar.volume > 0);
  const traded = parts.length > 0 && widest(parts.map(tradedSpan));
  const { open } = earlier;
  return {
    timestamp: earlier.timestamp,
    open,
    ...drawn,
    close: later.close,
    volume,
    ...(traded && (parts.some((part) => tradedAtPrice(part, open)) ? toldOf({ ...drawn, open }, traded) : insideOf(drawn, traded))),
    ...joinBought(earlier, later),
    ...(rate && { rate, trades: (earlier.trades ?? 0) + (later.trades ?? 0) }),
    ...(later.closing && { closing: later.closing }),
    ...breaks,
  };
}

const widest = (spans: readonly PriceSpan[]): PriceSpan => ({ high: Math.max(...spans.map(({ high }) => high)), low: Math.min(...spans.map(({ low }) => low)) });

/** Unknown when a bar that traded does not say its own. */
function joinBought(...bars: readonly Bar[]): Pick<Bar, "bought"> {
  const traded = bars.filter(({ volume }) => volume > 0);
  return traded.length && traded.every(({ bought }) => bought !== undefined) ? { bought: traded.reduce((sum, { bought }) => sum + bought!, 0) } : {};
}

function quoteCoins(atoms: bigint, quoteDecimals: number | null): number {
  return Number(shiftDecimal(atoms.toString(), -(quoteDecimals ?? 0)));
}

/** USD per whole quote coin as a candle or one trade paid: its dollars over its quote volume. Undefined when no trade had a dollar price. */
function tradedRate(volumeUsd: string | null | undefined, volume: number): number | undefined {
  return volumeUsd && volume ? Number(volumeUsd) / volume || undefined : undefined;
}

/** The rate each bar was drawn closing at in this visit, by its start, and the close in the quote coin it was for. */
export type KeptClosings = ReadonlyMap<number, Readonly<{ close: number; closing: number }>>;

type NewestTrade = Readonly<{ trades: readonly ActivityRow[]; interval: CandleInterval; quoteDecimals: number | null; now: number; running: number }>;

/**
 * The rate the newest bar closes at: that of its last trade in the page's list, newest first. A bar without any dollars
 * in the bucket that started at `running` was just traded, so it takes the rate `now`.
 */
function newestClosing(bar: Bar, { trades, interval, quoteDecimals, now, running }: NewestTrade): number | undefined {
  for (const trade of trades) {
    if (!isActivityTrade(trade) || candleBucketStart(interval, trade.timestampMs) !== bar.timestamp) continue;
    const closing = tradedRate(trade.volumeUsd, quoteCoins(trade.amounts.quote ?? 0n, quoteDecimals));
    if (closing) return closing;
  }
  return !bar.rate && bar.timestamp >= running ? now : undefined;
}

/**
 * The bars with the rate each closes at, where it is known. A trade that came live says it, also one at the same close
 * as the trade before it. A bar that does not say keeps the rate it was `kept` at while its close is the same: when its
 * bucket ends, the server's own candle takes its place or the next bar comes, nobody has traded in it, so it does not move.
 */
export function withClosings(bars: readonly Bar[], kept: KeptClosings, newestTrade: NewestTrade): readonly Bar[] {
  const newest = bars.findLast((bar) => bar.volume > 0);
  return bars.map((bar) => {
    if (bar.volume === 0) return bar;
    const held = kept.get(bar.timestamp);
    let closing = bar.closing ?? (held?.close === bar.close ? held.closing : undefined);
    if (bar === newest) closing ??= newestClosing(bar, newestTrade);
    return closing && closing !== bar.closing ? { ...bar, closing } : bar;
  });
}

/** `kept` with the rate of every bar that has one, without those that left the plot. The same map when nothing is new. */
export function keepClosings(kept: KeptClosings, bars: readonly Bar[]): KeptClosings {
  const moved = bars.flatMap(({ timestamp, close, closing }) => {
    const held = kept.get(timestamp);
    return closing && (held?.close !== close || held.closing !== closing) ? [[timestamp, { close, closing }] as const] : [];
  });
  return moved.length ? new Map([...kept, ...moved].filter(([start]) => start >= bars[0]!.timestamp)) : kept;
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
 * either. Those, and bars without trades, hold the last rate known, so a bar keeps its value while the quote coin
 * ticks; bars before the first take the first. Empty when none is known. The newest bar has no bar after it: the rate
 * its last trade paid stands in for one, and for its own when that is left out. The rate `now` is second best there,
 * and says nothing when no bar came before either: the quote coin can have moved since.
 */
function barRates(bars: readonly Bar[], now?: number): readonly number[] {
  const traded = bars.flatMap(({ volume, rate, trades }, index) => volume > 0 ? [{ index, rate, trades }] : []);
  const newest = traded.at(-1)?.index ?? -1;
  const closing = bars[newest]?.closing;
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
    else if (index === newest) short = before ? underBefore && under(rate, closing ?? now) : under(rate, closing);
    if (trades === 1 || !short) rates.set(index, rate);
  });
  const own = bars.map(({ closing }, index) => rates.get(index) ?? closing);
  let held = own.find(Boolean);
  return held === undefined ? [] : own.map((rate) => held = rate ?? held!);
}

/** Rates divided out of volumes differ in their last digits. That is not a move. */
function sameDollars(a: number, b: number): boolean {
  return Math.abs(a - b) <= b * 1e-9;
}

/** What a bar says of the trades it lacks and of where it opens. */
function known({ unseen, breaks, starts }: Bar): Pick<Bar, "unseen" | "breaks" | "starts"> {
  return { ...(unseen && { unseen }), ...(breaks && { breaks }), ...(starts && { starts }) };
}

/**
 * Bars in the quote coin at what one quote coin was `worth` as each traded, and `closing` each. `joined`: a bar opens at
 * the close drawn before it, however long ago that was, and never over trades nobody here saw.
 */
function barsAt(bars: readonly Bar[], worth: readonly number[], closing: readonly number[], joined: boolean): readonly Bar[] {
  const drawn: Bar[] = [];
  for (const [index, bar] of bars.entries()) {
    const { timestamp, volume } = bar;
    const before = bars[index - 1];
    const value = bar.close * closing[index]!;
    if (volume === 0) {
      drawn.push({ ...flatBar(timestamp, before?.close === bar.close ? drawn[index - 1]!.close : value), ...known(bar) });
      continue;
    }
    // An inherited open is no trade of this bar. A high or low that only the open reached is worth what the open is.
    const inherited = before !== undefined && connects(before, bar) && bar.open === before.close;
    const carried = joined && inherited ? drawn[index - 1]!.close : null;
    // Where its trades are known, one at that same price in the quote coin still paid its own rate.
    const priced = (price: number) => carried !== null && price === bar.open && !bar.traded ? carried : price * worth[index]!;
    const open = carried ?? priced(bar.open);
    const close = sameDollars(value, open) ? open : value;
    const reached = pastOpen(bar);
    const span = { high: Math.max(priced(reached.high), open, close), low: Math.min(priced(reached.low), open, close) };
    drawn.push({ timestamp, open, ...span, close, volume, ...tradedAt(bar, span, close, (price) => price === bar.close ? close : priced(price)), turnover: volume * worth[index]!, ...(bar.bought !== undefined && { bought: bar.bought }), ...(inherited && { inherited }), ...known(bar) });
  }
  return drawn;
}

/** How far a bar goes for more than its open's sake: its trades say so where it ends at that open. */
function pastOpen(bar: Bar): PriceSpan {
  const { high, low } = tradedSpan(bar);
  return { high: bar.high === bar.open ? high : bar.high, low: bar.low === bar.open ? low : bar.low };
}

/** `traded` of a bar drawn over `span`. An open can stand past every trade because the quote coin moved while nobody traded. */
function tradedAt(bar: Bar, span: PriceSpan, close: number, value: (price: number) => number): Pick<Bar, "traded"> {
  const { high, low } = tradedSpan(bar);
  const traded = { high: Math.max(value(high), close), low: Math.min(value(low), close) };
  return bar.traded ? toldOf({ ...span, open: value(bar.open) }, traded) : insideOf(span, traded);
}

/**
 * Bars in the quote coin, drawn in dollars. Each uses the quote coin's price of its own time, so a finished bar keeps the
 * value it traded at and a day the quote coin moved shows in the coin's dollar price.
 *
 * A bar moves only when somebody trades. It closes at the dollars of its last trade where they are known
 * (`withClosings`), so it agrees with the price tag as the coin trades. What a coin is worth since is on the tag alone:
 * `now`, what one quote coin is worth on this scale today (its USD price, times `coins` when the scale is a market cap),
 * is drawn only when no bar's own price is known.
 *
 * A bar opens at the close before it in dollars, also after days without a trade, so the candles stay one line (Jose,
 * 2026-12-30). What the quote coin did meanwhile is then part of its body, and `traded` keeps what its trades paid.
 */
export function dollarBars(bars: readonly Bar[], now: number, coins: number | null): readonly Bar[] {
  const rates = coins ? barRates(bars, now / coins) : [];
  const worth = bars.map((_, index) => coins && rates.length ? rates[index]! * coins : now);
  const closing = bars.map((bar, index) => coins && bar.closing ? bar.closing * coins : worth[index]!);
  return barsAt(bars, worth, closing, true);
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
  return bars.map((bar, index) => {
    const { open, close, volume, inherited, starts } = bar;
    if (volume === 0) return 0;
    if (bar.traded) return bar.traded.high;
    const { high } = bar;
    const carried = !starts && (index > 0 ? inherited ?? open === bars[index - 1]!.close : !openTraded);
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
 * The highest a chart proves, for the high's line: the price `now` and its bars' own highs, unless they are too long to
 * say it (`preciseDollars`). The line itself starts from a nearer read.
 */
export function provenHigh(bars: readonly Bar[], openTraded: boolean, precise: boolean, now: number | null): number {
  return Math.max(now ?? 0, precise ? tradedHigh(bars, openTraded) : 0);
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
  return rates.length ? tradedHighs(barsAt(bars, rates, rates, false), openTraded) : [];
}

/** A coin's dollar high and the hour it was reached, when a read said it that nearly. */
export type DollarPeak = Readonly<{ usd: number; at?: number }>;

/** The highest the bars traded at in dollars, each at its own time's price, and the bar that did. Null when none has a dollar price. */
export function dollarPeak(bars: readonly Bar[], openTraded: boolean): Required<DollarPeak> | null {
  const highs = dollarHighs(bars, openTraded);
  if (!highs.length) return null;
  const usd = highestOf(highs);
  return { usd, at: bars[highs.indexOf(usd)]!.timestamp };
}

/**
 * Dollar bars that agree with the high's line. Bars longer than an hour count their high at an average rate
 * (`preciseDollars`), so the one the high was in could end under the line, and another over it. That one takes the high,
 * and no other stands above it. A bar always reaches its own open and close.
 *
 * `peaks` is each high the visit saw, oldest first: the line is at the last one. A bar goes by the last peak up to its
 * own time, or by the first, so one that ended before the high was raised stays as it was drawn.
 */
export function atPeaks(bars: readonly Bar[], interval: CandleInterval, peaks: readonly DollarPeak[]): readonly Bar[] {
  if (!peaks.length || preciseDollars(interval)) return bars;
  const reached = peaks.map(({ at }) => at === undefined ? -Infinity : candleBucketStart(interval, at));
  return bars.map((bar) => {
    const last = Math.max(0, reached.findLastIndex((start) => start <= bar.timestamp));
    const { usd } = peaks[last]!;
    const traded = reached[last] === bar.timestamp ? usd : Math.min(bar.high, usd);
    const high = Math.max(traded, bar.open, bar.close);
    // The same bar where nothing moved: an older bar that changes reloads the whole chart.
    if (sameDollars(high, bar.high)) return bar;
    const { traded: known, ...rest } = bar;
    const top = reached[last] === bar.timestamp ? usd : Math.min(known?.high ?? bar.high, usd);
    return { ...rest, high, ...insideOf({ high, low: bar.low }, { high: Math.max(top, bar.close), low: known?.low ?? bar.low }) };
  });
}
