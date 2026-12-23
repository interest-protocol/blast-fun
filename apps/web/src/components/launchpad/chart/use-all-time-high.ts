import { createContext, useEffect, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { readPoolCandles, type CandleRequest, type PoolCandlePage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { barReader, dollarHigh, dollarOpen, firstRate, opensAtTrade, type Bar } from "#web/components/charts/kline/candle-bars.ts";
import { highestPrice, type KeyLevel } from "#web/components/charts/kline/key-levels.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readChartSnapshot, type ChartPoolRead, type ChartSnapshot, type ChartSource } from "./chart-client";
import type { DrawnSeries } from "./chart-geometry.ts";
import { chartRequest, pageTruncated, type ChartControls } from "./chart-model";

const DAY_MS = 86_400_000;
const QUARTER_HOURS_PER_DAY = 96;
/** Daily candles cover a coin's whole life in one page (a page holds years of days). */
const LIFETIME: ChartControls = { range: "all", interval: "1d" };

/** Candles as the chart reads them, in atoms. */
const readAtoms = barReader(0, 0);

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
  /** The dollars per quote atom the whole history counts at, when no trade in it recorded its dollars. */
  par?: number;
}>;

/** What the lifetime read answers: the high, and the dollars per coin atom the chart's first bar opened at. */
export type Lifetime = LifetimeHigh & Readonly<{ firstUsd: number | null }>;

type ReadCandles = (poolKey: string, request: CandleRequest) => Promise<PoolCandlePage | null>;

/** A pool's candles, or null when they did not answer. */
export async function readCandlePage(poolKey: string, request: CandleRequest, dependencies: MarketDataDependencies): Promise<PoolCandlePage | null> {
  const read = await readPoolCandles(poolKey, request, dependencies);
  return read.status === "unavailable" || read.data.kind === "refused" ? null : read.data.value;
}

/**
 * The highest and the first price in a lifetime read. A pool that failed, or a page cut short by its limit, cannot
 * prove a lifetime high, so the answer is null rather than the high of what arrived. A curve opens at its launch price
 * (`opening`), before its first trade, as its chart does.
 */
export function lifetimeHigh(snapshot: Pick<ChartSnapshot, "pools">, now: number, { opening, quoteType }: Pick<ChartSource, "opening" | "quoteType"> = {}): Lifetime | null {
  const request = chartRequest(LIFETIME, now);
  const history: DrawnSeries[] = [];
  for (const [, { section, page }] of snapshot.pools) {
    if (section.state === "empty") continue;
    if ((section.state !== "available" && section.state !== "stale") || !page || pageTruncated(page, request)) return null;
    history.push({ source: page.source, page });
  }
  const price = highestPrice(history.flatMap(({ page }) => page.candles.map((candle) => candle.high)));
  if (!price) return null;
  const traded = readAtoms(history);
  const par = traded.some((bar) => bar.rate) ? undefined : dollarCoinPar(quoteType);
  const bars = barsAtPar(traded, par);
  const launched = opening && history[0]?.source === "curve" ? [{ ...bars[0]!, open: Number(opening.price) }, ...bars.slice(1)] : bars;
  return { price, usd: dollarHigh(bars, true), firstUsd: dollarOpen(launched), ...(par && { par }) };
}

/**
 * The lifetime with its first price at the quote coin's price of the first trade. A daily candle has only the day's
 * average, and the quote coin can move more in that day than the coin has since. The quarter hours of the first day say
 * it nearer. That average stays when they do not answer, or when the day itself has no dollars.
 */
export async function atFirstTrade(lifetime: Lifetime | null, pools: ChartSnapshot["pools"], read: ReadCandles): Promise<Lifetime | null> {
  const days = readAtoms(pools.flatMap(([, { page }]) => page ? [{ source: page.source, page }] : []));
  const [day] = days;
  const oldest = pools.find(([, { page }]) => page?.candles[0]?.bucketStart === day?.timestamp);
  if (!lifetime?.firstUsd || !day?.rate || !oldest) return lifetime;
  const page = await read(oldest[0], { interval: "15m", from: day.timestamp, to: day.timestamp + DAY_MS, limit: QUARTER_HOURS_PER_DAY }).catch(() => null);
  if (!page?.candles.length) return lifetime;
  const average = dollarOpen(days)! / day.open;
  const firstUsd = lifetime.firstUsd / average * firstRate(readAtoms([{ source: page.source, page }]), average);
  return { ...lifetime, firstUsd, usd: Math.max(lifetime.usd ?? 0, firstUsd) };
}

const allTimeHighKey = (coinType: string | null) => ["coin-all-time-high", coinType] as const;
/** The chart folds newer highs in from its own candles, so the daily read can be minutes old. */
const LIFETIME_CACHE = { staleTime: 5 * 60_000, gcTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false } as const;

/** The coin's all-time high and first price from its daily history: one cached read per pool per coin, shared by every caller. */
export function useAllTimeHigh(coinType: string, source: ChartSource, dependencies: MarketDataDependencies, enabled = false) {
  const { data } = useQuery({
    queryKey: allTimeHighKey(coinType),
    enabled: enabled && !!source.curvePoolKey,
    queryFn: async () => {
      const now = Date.now();
      const snapshot = await readChartSnapshot(source, LIFETIME, dependencies, now);
      return atFirstTrade(lifetimeHigh(snapshot, now, source), snapshot.pools, (pool, request) => readCandlePage(pool, request, dependencies));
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
      return atFirstTrade(lifetimeHigh({ pools }, readAt, { quoteType }), pools, (_, request) => read.candles(request, signal));
    },
    ...LIFETIME_CACHE,
  }, useAppQueryClient());
  return data ?? null;
}

/**
 * The same read for the page header, which never starts it: undefined until the chart's read answers, null when the
 * history cannot prove a lifetime high or the read failed.
 */
export function useSharedAllTimeHigh(coinType: string | null): string | null | undefined {
  const { data, isError } = useQuery({ queryKey: allTimeHighKey(coinType), queryFn: skipToken }, useAppQueryClient());
  const known = data as LifetimeHigh | null | undefined;
  if (known) return known.price;
  return isError ? null : known;
}

/**
 * The dollars per coin atom the chart opens at (`firstUsd`) or was highest at (`usd`), from the same shared read, which
 * this never starts. Undefined until that read answers, null when it failed or no bar has a dollar price.
 */
export function useSharedLifetimeUsd(coinType: string | null, figure: "usd" | "firstUsd"): number | null | undefined {
  const { data, isError } = useQuery({ queryKey: allTimeHighKey(coinType), queryFn: skipToken }, useAppQueryClient());
  const known = data as Lifetime | null | undefined;
  if (known) return known[figure] ?? null;
  return isError ? null : known;
}

/**
 * Raises the shared high when the live price passes it, so the header and the chart's ATH line read one value: a
 * spike after the daily read answered shows in both, and stays after the price falls back.
 */
export function useRaiseAllTimeHigh(coinType: string | null, price: string | null | undefined) {
  const client = useAppQueryClient();
  useEffect(() => {
    if (!coinType || !price) return;
    const key = allTimeHighKey(coinType);
    const known = client.getQueryData<LifetimeHigh | null>(key);
    // Only a proven lifetime high is raised: a missing or unprovable one stays unknown.
    if (known && highestPrice([known.price, price]) !== known.price) client.setQueryData(key, { ...known, price });
  }, [client, coinType, price]);
}

/**
 * The same for the high in dollars, from the candles on the chart, each at its own time's quote rate: a new high stays
 * after its candle leaves the range, and a tick of the quote coin raises nothing. A candle that opened above all its
 * trades hides which of them was highest, so its close stands in and the line can read low, never too high.
 *
 * `known` is the high now. It can arrive after the candles, and from days, each at its average rate, so the candles
 * are held against it whenever either changes.
 */
export function useRaiseDollarHigh(coinType: string | null, drawn: readonly DrawnSeries[], known: number | null) {
  const client = useAppQueryClient();
  useEffect(() => {
    if (!coinType || !known) return;
    // Held against the saved high as it is now, which can be newer than the one drawn. An undefined answer saves nothing.
    client.setQueryData<LifetimeHigh | null>(allTimeHighKey(coinType), (high) => {
      if (!high?.usd) return undefined;
      const bars = readAtoms(drawn);
      const usd = Math.max(high.usd, dollarHigh(barsAtPar(bars, high.par), opensAtTrade(drawn)) ?? 0);
      const { par, ...atRates } = high;
      // A recorded price ends the count at par, so a later range without dollars cannot pass it.
      if (par && bars.some((bar) => bar.rate)) return { ...atRates, usd };
      return usd > high.usd ? { ...high, usd } : undefined;
    });
  }, [client, coinType, drawn, known]);
}

/** The lifetime high CoinChart read, for the chart's ATH line. */
export const AllTimeHigh = createContext<LifetimeHigh | null>(null);
