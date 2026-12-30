import { createContext, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { replaceEqualDeep, useQuery } from "@tanstack/react-query";
import { candleBucketStart, readPoolCandles, type CandleRequest, type PoolCandlePage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { barReader, dollarHighs, dollarOpen, dollarPeak, firstRate, opensAtTrade, preciseDollars, type Bar, type DollarPeak } from "#web/components/charts/kline/candle-bars.ts";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { highestPrice, type KeyLevel } from "#web/components/charts/kline/key-levels.ts";
import type { CandleTrade } from "#web/components/charts/candle-trade.ts";
import { QueryRefusal, QueryTransientError } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSharedRead } from "#web/lib/query/use-shared-read.ts";
import { readChartSnapshot, type ChartPoolRead, type ChartSnapshot, type ChartSource } from "./chart-client";
import type { DrawnSeries } from "./chart-geometry.ts";
import { chartRequest, pageTruncated, type ChartControls } from "./chart-model";

const DAY_MS = 86_400_000;
const QUARTER_HOURS_PER_DAY = 96;
const HOURS_PER_DAY = 24;
/** The days read again by the hour for the dollar high: first the best few, each near enough to the best to beat it, then any the answer does not beat, up to `PEAK_READS` days. */
const PEAK_DAYS = 3;
const PEAK_READS = 8;
const PEAK_SHARE = .9;
/** Daily candles cover a coin's whole life in one page (a page holds years of days). */
const LIFETIME: ChartControls = { range: "all", interval: "1d" };

/** Candles as the chart reads them, in atoms. */
const readAtoms = barReader(0, 0);

/** The bars of every pool that answered, one per bucket. */
function poolBars(pools: ChartSnapshot["pools"]): readonly Bar[] {
  return readAtoms(pools.flatMap(([, { page }]) => page ? [{ source: page.source, page }] : []));
}

/** Bars at `par` dollars per quote atom, unless a trade recorded its dollars, which always lead. */
function barsAtPar(bars: readonly Bar[], par: number | undefined): readonly Bar[] {
  return !par || bars.some((bar) => bar.rate) ? bars : bars.map((bar) => ({ ...bar, rate: par }));
}

/** Dollars per atom of a dollar coin, which counts as $1 while its price is not known, as everywhere on the site. */
function dollarCoinPar(quoteType: string | null | undefined): number | undefined {
  const quote = quoteType ? coreCoin(quoteType) : undefined;
  return quote?.category === "Stablecoin" ? 10 ** -quote.decimals : undefined;
}

/**
 * The highest price in quote atoms per coin atom, and the highest in dollars per coin atom, each at its own time's
 * quote rate. The two can fall on different days, as the quote coin moves too. No dollar price in any day is a null.
 */
export type LifetimeHigh = Required<Pick<KeyLevel, "price" | "usd">> & Readonly<{
  /** The hour the dollar high was reached, or the trade's own time. Missing when only its day is known. */
  usdAt?: number;
  /** The dollars per quote atom the whole history counts at, when no trade in it recorded its dollars. */
  par?: number;
  /** Independent live evidence survives a history refresh. Estimates from earlier candles do not. */
  observed?: Readonly<{ price: string; peak?: DollarPeak; hasRate: boolean }>;
  /** Listed pool estimates must never reshape the underlying candles. */
  listed?: boolean;
  /** The dollar highs the visit saw before this one, oldest first: the first read's, then the last of each hour. */
  before?: readonly DollarPeak[];
}>;

/** What the lifetime read answers: the high, and the dollars per coin atom the chart's first bar opened at, with its time when a read said it nearer than a day. */
export type Lifetime = LifetimeHigh & Readonly<{ firstUsd: number | null; firstAt?: number }>;

/** The high once `peak` was reached. The same object when it was already as high. */
function reaching<High extends LifetimeHigh>(known: High, { usd, at }: DollarPeak): High {
  return known.usd !== null && known.usd >= usd ? known : { ...known, usd, usdAt: at };
}

type ReadCandles = (poolKey: string, request: CandleRequest) => Promise<PoolCandlePage | null>;

/** A pool's candles, or null when they did not answer. */
export async function readCandlePage(poolKey: string, request: CandleRequest, dependencies: MarketDataDependencies): Promise<PoolCandlePage | null> {
  const read = await readPoolCandles(poolKey, request, dependencies);
  return read.status === "unavailable" || read.data.kind === "refused" ? null : read.data.value;
}

/** Throws where a pool's missing history is worth asking for again: an outage, or a pool the market read does not know yet. */
function throwIfAskedAgain(reason: string): void {
  if (reason === "refused:not_found") throw new QueryRefusal("not_found", { httpStatus: 404 });
  if (!reason.startsWith("refused:") && reason !== "migration-history-mismatch") throw new QueryTransientError();
}

/**
 * The highest and the first price in a lifetime read. A page cut short by its limit cannot prove a lifetime high, so the
 * answer is null rather than the high of what arrived. So is a pool that is refused or whose history names another
 * migration. One that did not answer proves nothing: that is an error, never a saved "no high". A curve opens at its
 * launch price (`opening`), before its first trade, as its chart does.
 */
export function lifetimeHigh(snapshot: Pick<ChartSnapshot, "pools">, now: number, { opening, quoteType }: Pick<ChartSource, "opening" | "quoteType"> = {}): Lifetime | null {
  const request = chartRequest(LIFETIME, now);
  const history: DrawnSeries[] = [];
  for (const [, { section, page }] of snapshot.pools) {
    if (section.state === "unavailable") throwIfAskedAgain(section.reason);
    if (section.state === "empty") continue;
    if (!page || pageTruncated(page, request)) return null;
    history.push({ source: page.source, page });
  }
  const price = highestPrice(history.flatMap(({ page }) => page.candles.map((candle) => candle.high)));
  if (!price) return null;
  const traded = readAtoms(history);
  const par = traded.some((bar) => bar.rate) ? undefined : dollarCoinPar(quoteType);
  const bars = barsAtPar(traded, par);
  const launched = opening && history[0]?.source === "curve" ? [{ ...bars[0]!, open: Number(opening.price) }, ...bars.slice(1)] : bars;
  return { price, usd: dollarPeak(bars, true)?.usd ?? null, firstUsd: dollarOpen(launched), ...(par && { par }) };
}

/**
 * The lifetime with its first price at the quote coin's price of the first trade. A daily candle has only the day's
 * average, and the quote coin can move more in that day than the coin has since. The quarter hours of the first day say
 * it nearer. That average stays when they do not answer, or when the day itself has no dollars.
 */
export async function atFirstTrade(lifetime: Lifetime | null, pools: ChartSnapshot["pools"], read: ReadCandles): Promise<Lifetime | null> {
  const days = poolBars(pools);
  const [day] = days;
  const oldest = pools.find(([, { page }]) => page?.candles[0]?.bucketStart === day?.timestamp);
  if (!lifetime?.firstUsd || !day?.rate || !oldest) return lifetime;
  const page = await read(oldest[0], { interval: "15m", from: day.timestamp, to: day.timestamp + DAY_MS, limit: QUARTER_HOURS_PER_DAY }).catch(() => null);
  if (!page?.candles.length) return lifetime;
  const average = dollarOpen(days)! / day.open;
  const firstUsd = lifetime.firstUsd / average * firstRate(readAtoms([{ source: page.source, page }]), average);
  const firstAt = page.candles[0]!.bucketStart;
  return reaching({ ...lifetime, firstUsd, firstAt }, { usd: firstUsd, at: firstAt });
}

/** One day's dollar high and its hour, or null when a pool that traded that day did not answer, or had no dollars. */
async function dayHigh(day: number, pools: ChartSnapshot["pools"], opened: boolean, read: ReadCandles): Promise<DollarPeak | null> {
  const traded = pools.filter(([, { page }]) => page?.candles.some((candle) => candle.bucketStart === day));
  const pages = await Promise.all(traded.map(([pool]) =>
    read(pool, { interval: "1h", from: day, to: day + DAY_MS, limit: HOURS_PER_DAY }).catch(() => null)));
  const history = pages.flatMap((page) => page ? [{ source: page.source, page }] : []);
  return history.length === pages.length ? dollarPeak(readAtoms(history), opened) : null;
}

/**
 * The dollar high from the hours of the best days. A daily candle prices its high at the day's average rate, so when the
 * quote coin fell or rose that day it names a price nobody paid. When the best days fall short of what the next ones say,
 * those are read too. A day that does not answer keeps its average. Null where the days already say it: no dollars, or a
 * quote that is itself a dollar.
 */
export async function peakUsd(lifetime: Lifetime | null, pools: ChartSnapshot["pools"], read: ReadCandles, quoteType?: string | null): Promise<DollarPeak | null> {
  if (!lifetime?.usd || dollarCoinPar(quoteType)) return null;
  const least = lifetime.usd * PEAK_SHARE;
  const days = poolBars(pools);
  const highs = dollarHighs(days, true);
  const ranked = days.map(({ timestamp }, index) => ({ timestamp, high: highs[index]!, opened: index === 0 || days[index]!.starts === true })).sort((a, b) => b.high - a.high);
  const byTheHour = (some: typeof ranked) =>
    Promise.all(some.map(async ({ timestamp, high, opened }): Promise<DollarPeak> => await dayHigh(timestamp, pools, opened, read) ?? { usd: high }));
  const top = (peaks: readonly DollarPeak[]) => peaks.reduce((highest, peak) => peak.usd > highest.usd ? peak : highest);
  const best = ranked.slice(0, PEAK_DAYS).filter(({ high }) => high >= least);
  const highest = top(await byTheHour(best));
  const above = ranked.slice(best.length, PEAK_READS).filter(({ high }) => high > highest.usd);
  return top([highest, ...await byTheHour(above)]);
}

/** The lifetime from its days, with its two dollar figures read nearer: both reads go out at once. */
async function nearerLifetime(snapshot: Pick<ChartSnapshot, "pools">, now: number, source: Pick<ChartSource, "opening" | "quoteType">, read: ReadCandles): Promise<Lifetime | null> {
  const days = lifetimeHigh(snapshot, now, source);
  const [lifetime, peak] = await Promise.all([atFirstTrade(days, snapshot.pools, read), peakUsd(days, snapshot.pools, read, source.quoteType)]);
  return lifetime && peak ? reaching({ ...lifetime, usd: peak.usd, usdAt: peak.at }, { usd: lifetime.firstUsd ?? 0, at: lifetime.firstAt }) : lifetime;
}

const hourOf = (at: number | undefined) => at === undefined ? null : candleBucketStart("1h", at);

/** The lifetime now, with the highs it has passed since the visit's first read: a finished candle stays drawn to those. */
function withHighsBefore(known: Lifetime | null | undefined, now: Lifetime | null): Lifetime | null {
  if (!known?.usd || !now?.usd) return now;
  const merged = includeTrades(now, now.observed ?? known.observed);
  if (!merged.usd || merged.usd < known.usd) return merged;
  let { before } = known;
  const replaced = before !== undefined && hourOf(known.usdAt) === hourOf(merged.usdAt);
  if (merged.usd > known.usd && !replaced) before = [...before ?? [], { usd: known.usd, at: known.usdAt }];
  return replaceEqualDeep(known, before ? { ...merged, before } : merged);
}

/** A new coin's pool is known within seconds. One that stays unknown is not asked for again. */
const UNKNOWN_POOL_RETRIES = 3;
const allTimeHighKey = (coinType: string | null) => ["coin-all-time-high", coinType] as const;
/**
 * The chart folds newer highs in from its own candles, so the daily read can be minutes old. Each write to the cache,
 * a read's or a raise, goes through `withHighsBefore`.
 */
const LIFETIME_CACHE = {
  staleTime: 5 * 60_000, gcTime: 10 * 60_000, refetchOnWindowFocus: false,
  retry: (failures: number, error: Error) => failures < (error instanceof QueryRefusal ? UNKNOWN_POOL_RETRIES : 1),
  structuralSharing: (known: unknown, now: unknown) => withHighsBefore(known as Lifetime | null | undefined, now as Lifetime | null),
} as const;

/** The coin's all-time high and first price from its daily history: one cached read per pool per coin, shared by every caller. */
export function useAllTimeHigh(coinType: string, source: ChartSource, dependencies: MarketDataDependencies, enabled = false) {
  const { data } = useQuery({
    queryKey: allTimeHighKey(coinType),
    enabled: enabled && !!source.curvePoolKey,
    queryFn: async () => {
      const now = Date.now();
      const snapshot = await readChartSnapshot(source, LIFETIME, dependencies, now);
      return nearerLifetime(snapshot, now, source, (pool, request) => readCandlePage(pool, request, dependencies));
    },
    ...LIFETIME_CACHE,
  }, useAppQueryClient());
  return data ?? null;
}

/**
 * The same read for a chart of one venue pool with no curve (a sale's live pool, a listed coin's), read with that chart's
 * own pool reader and shared under the same key, which the header reads and raises. Null for no coin.
 *
 * The key names the coin, not the reader: a coin's page charts either its curve (`useAllTimeHigh`) or one venue
 * pool, never both, so one reader fills it. A page that ever charts both must split the key first.
 */
export function usePoolAllTimeHigh(coinType: string | null, poolKey: string, quoteType: string | undefined, charted: boolean, read: Readonly<{
  chart: (controls: ChartControls, signal: AbortSignal) => Promise<ChartPoolRead & Readonly<{ readAt: number }>>;
  candles: (request: CandleRequest, signal: AbortSignal) => ReturnType<ReadCandles>;
}>) {
  // The lifetime read waits for the chart's first answer, so a pool the market read does not know is asked once;
  // a range switch, which empties the chart's read until it lands, keeps the line.
  const [answered, setAnswered] = useState(charted);
  if (charted && !answered) setAnswered(true);
  const { data } = useQuery({
    queryKey: allTimeHighKey(coinType),
    enabled: coinType !== null && answered,
    queryFn: async ({ signal }) => {
      const { readAt, ...pool } = await read.chart(LIFETIME, signal);
      const pools = [[poolKey, pool]] as const;
      return nearerLifetime({ pools }, readAt, { quoteType }, (_, request) => read.candles(request, signal));
    },
    ...LIFETIME_CACHE,
  }, useAppQueryClient());
  return data ?? null;
}

/**
 * The dollars per coin atom the chart opens at (`firstUsd`) or was highest at (`usd`), from the same shared read, which
 * this never starts. Undefined until that read answers, null when no bar has a dollar price or the history cannot prove
 * a lifetime high. Null after a failure too, also while the chart asks again, so the header does not flicker.
 */
export function useSharedLifetimeUsd(coinType: string | null, figure: "usd" | "firstUsd"): number | null | undefined {
  return useSharedRead<Lifetime | null, number | null | undefined>(allTimeHighKey(coinType), (state) => {
    const known = state?.data;
    if (known) return known[figure] ?? null;
    return state?.errorUpdateCount ? null : known;
  });
}

function includeTrades<T extends LifetimeHigh>(history: T, observed: LifetimeHigh["observed"]): T {
  if (!observed) return history;
  const price = highestPrice([history.price, observed.price]) ?? history.price;
  const combined = { ...history, price, observed, ...(observed.hasRate && history.par ? { par: undefined } : {}) };
  return history.usd && observed.peak ? reaching(combined, observed.peak) : combined;
}

function raisedBy(high: LifetimeHigh, point: HighSample): LifetimeHigh {
  if (!point.traded) {
    const price = highestPrice([high.price, point.price]) ?? high.price;
    return price === high.price ? high : { ...high, price };
  }
  const last = high.observed;
  const price = highestPrice([last?.price ?? point.price, point.price]) ?? point.price;
  const rate = point.rate ?? high.par;
  const usd = rate ? Number(point.price) * rate : 0;
  const peak = usd > (last?.peak?.usd ?? 0) ? { usd, at: point.at } : last?.peak;
  const hasRate = !!point.rate || !!last?.hasRate;
  if (last && price === last.price && peak === last.peak && hasRate === last.hasRate) return high;
  return includeTrades(high, { price, peak, hasRate });
}

type HighSample = Readonly<{ price: string; rate: number | null; at: number; traded: boolean }>;

// History determines whether stablecoin parity applies. Keep only the quote, unpriced trade and dollar peaks
// until then. An opening quote can raise the quote high, but has no known execution rate.
function pendingPeaks(samples: HighSample[]) {
  const quote = (a: HighSample, b: HighSample) => highestPrice([a.price, b.price]) === b.price ? b : a;
  const dollars = (sample: HighSample) => Number(sample.price) * (sample.rate ?? 0);
  const peaks = new Set([samples.reduce(quote)]);
  const trades = samples.filter(sample => sample.traded);
  if (trades.length) {
    const unpriced = trades.filter(sample => sample.rate === null);
    if (unpriced.length) peaks.add(unpriced.reduce(quote));
    peaks.add(trades.reduce((a, b) => dollars(a) >= dollars(b) ? a : b));
  }
  return [...peaks];
}

function useLiveHigh(coinType: string | null, known: boolean) {
  const client = useAppQueryClient();
  const pending = useRef<{ coinType: string; samples: HighSample[] } | null>(null);
  const publish = useCallback((sample?: HighSample) => {
    if (pending.current?.coinType !== coinType) pending.current = null;
    if (!coinType) return;
    const samples = pending.current?.samples ?? [];
    if (sample) samples.push(sample);
    if (!samples.length) return;
    const key = allTimeHighKey(coinType);
    if (!client.getQueryData(key)) {
      pending.current = { coinType, samples: pendingPeaks(samples) };
      return;
    }
    pending.current = null;
    client.setQueryData<LifetimeHigh | null>(key, high => {
      if (!high) return undefined;
      const next = samples.reduce(raisedBy, high);
      return next === high ? undefined : next;
    });
  }, [client, coinType]);
  useEffect(() => { publish(); }, [known, publish]);
  return publish;
}

/**
 * Raises the shared high when the live price passes it, so the header and the chart's ATH line read one value: a
 * spike after the daily read answered shows in both, and stays after the price falls back.
 *
 * `quoteUsd` is the dollars per quote atom now. A price that moves while the page is open was just traded, so it counts
 * at that, unless that rate is an old one (`late`). The price the page opened with can be hours old, and a tick of the quote coin alone raises nothing.
 */
export function useRaiseAllTimeHigh(coinType: string | null, price: string | null | undefined, quoteUsd: number | null) {
  const known = useSharedRead<Lifetime | null, boolean>(allTimeHighKey(coinType), state => !!state?.data);
  const publish = useLiveHigh(coinType, known);
  const late = useCoinPriceCurrency()?.late === true;
  const last = useRef({ coinType, price });
  const raise = useEffectEvent((price: string, traded: boolean) => {
    publish({ price, traded, rate: late ? null : quoteUsd, at: Date.now() });
  });
  useEffect(() => {
    const before = last.current;
    last.current = { coinType, price };
    if (coinType && price) raise(price, before.coinType === coinType && !!before.price && before.price !== price);
  }, [coinType, price]);
}

/** Capture each streamed trade before a single render can combine a spike and reversal. */
export function usePoolTradeHigh(coinType: string | null, quoteUsd: string | null | undefined, quoteDecimals: number | null, known: boolean) {
  const publish = useLiveHigh(coinType, known);
  const late = useCoinPriceCurrency()?.late === true;
  return (price: string, at: number) => {
    const rate = quoteUsd && !late && quoteDecimals !== null ? Number(quoteUsd) / 10 ** quoteDecimals : null;
    publish({ price, rate, at, traded: true });
  };
}

/**
 * The same for each trade that arrives while the chart is open, at the quote coin's price as it arrives. A candle longer
 * than an hour cannot say it, and the header can show two trades at once and miss the higher one. `known`: whether the
 * high is read; a trade that came first is held against it when it lands.
 */
export function useRaiseHighByTrade(coinType: string | null, trade: CandleTrade | null, quoteUsd: string | null | undefined, quoteDecimals: number | null, known: boolean) {
  const record = usePoolTradeHigh(coinType, quoteUsd, quoteDecimals, known);
  const raise = useEffectEvent(() => {
    if (trade?.trade.price) record(trade.trade.price, trade.trade.timestampMs);
  });
  const cursor = trade?.trade.cursor;
  useEffect(() => {
    if (coinType && cursor) raise();
  }, [coinType, cursor]);
}

/**
 * The same for the high in dollars, from the candles on the chart, each at its own time's quote rate: a new high stays
 * after its candle leaves the range, and a tick of the quote coin raises nothing. A candle that opened above all its
 * trades hides which of them was highest, so its close stands in and the line can read low, never too high. For the same
 * reason only a new listed pool wick can raise the estimate from candles longer than an hour.
 *
 * `known` is the high now. It can arrive after the candles, so they are held against it whenever either changes.
 */
export function useRaiseDollarHigh(coinType: string | null, drawn: readonly DrawnSeries[], known: number | null, listed = false) {
  const client = useAppQueryClient();
  useEffect(() => {
    if (!coinType || !known) return;
    // Held against the saved high as it is now, which can be newer than the one drawn. An undefined answer saves nothing.
    client.setQueryData<LifetimeHigh | null>(allTimeHighKey(coinType), (high) => {
      if (!high?.usd) return undefined;
      return fromDrawnHigh(high, drawn, listed);
    });
  }, [client, coinType, drawn, known, listed]);
}

/** Neighboring rates can fill gaps for drawing, but cannot prove a high. A wide candle
 * only adds evidence if its own wick exceeds the quote high already read more precisely. */
function candidatePeak(bars: readonly Bar[], opening: boolean, above: number): DollarPeak {
  const highs = dollarHighs(bars, opening);
  let peak: DollarPeak = { usd: 0 };
  for (const [index, bar] of bars.entries()) {
    if (!bar.volume || bar.high <= above) continue;
    // The last trade can have a conversion even if another trade left the whole candle
    // unpriced. It proves its own close, never the rate of an earlier wick.
    const close = bar.closing ? bar.close * bar.closing : 0;
    const wick = bar.rate && !(bar.closing && bar.high === bar.close) ? highs[index] ?? 0 : 0;
    const usd = Math.max(close, wick);
    if (usd > peak.usd) peak = { usd, at: bar.timestamp };
  }
  return peak;
}

function fromDrawnHigh(high: LifetimeHigh, drawn: readonly DrawnSeries[], listed: boolean) {
  const precise = drawn.every(({ page }) => preciseDollars(page.interval));
  if (!precise && !listed) return undefined;
  const bars = readAtoms(drawn);
  const above = precise ? 0 : Number(high.price);
  const priced = bars.some(bar => bar.rate || bar.closing);
  const candidates = priced ? bars : barsAtPar(bars, high.par);
  const raised = reaching(high, candidatePeak(candidates, opensAtTrade(drawn), above));
  const { par, ...atRates } = raised;
  // A recorded price ends the count at par, so a later range without dollars cannot pass it.
  if (par && priced) return atRates;
  return raised === high ? undefined : raised;
}

/** The lifetime high CoinChart read, for the chart's ATH line and the candle it was reached in. */
export const AllTimeHigh = createContext<LifetimeHigh | null>(null);
