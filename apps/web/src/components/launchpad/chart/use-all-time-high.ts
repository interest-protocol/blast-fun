import { createContext, useEffect, useEffectEvent, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { CandleTrade } from "#web/components/charts/candle-trade.ts";
import { barReader, dollarHigh } from "#web/components/charts/kline/candle-bars.ts";
import { highestPrice, type KeyLevel } from "#web/components/charts/kline/key-levels.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readChartSnapshot, type ChartPoolRead, type ChartSnapshot, type ChartSource } from "./chart-client";
import type { DrawnSeries } from "./chart-geometry.ts";
import { chartRequest, pageTruncated, type ChartControls } from "./chart-model";

/** Daily candles cover a coin's whole life in one page (a page holds years of days). */
const LIFETIME: ChartControls = { range: "all", interval: "1d" };

/**
 * The highest price in quote atoms per coin atom, and the highest in dollars per coin atom, each at its own time's
 * quote rate. The two can fall on different days, as the quote coin moves too. No dollar price in any day is a null.
 */
export type LifetimeHigh = Required<Pick<KeyLevel, "price" | "usd">>;

/**
 * The highest price in a lifetime read. A pool that failed, or a page cut short by its limit, cannot prove a
 * lifetime high, so the answer is null rather than the high of what arrived.
 */
export function lifetimeHigh(snapshot: Pick<ChartSnapshot, "pools">, now: number): LifetimeHigh | null {
  const request = chartRequest(LIFETIME, now);
  const history: DrawnSeries[] = [];
  for (const [, { section, page }] of snapshot.pools) {
    if (section.state === "empty") continue;
    if ((section.state !== "available" && section.state !== "stale") || !page || pageTruncated(page, request)) return null;
    history.push({ source: page.source, page });
  }
  const price = highestPrice(history.flatMap(({ page }) => page.candles.map((candle) => candle.high)));
  // Read as the chart reads them, in atoms.
  return price ? { price, usd: dollarHigh(barReader(0, 0)(history)) } : null;
}

const allTimeHighKey = (coinType: string | null) => ["coin-all-time-high", coinType] as const;
/** The chart folds newer highs in from its own candles, so the daily read can be minutes old. */
const LIFETIME_CACHE = { staleTime: 5 * 60_000, gcTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false } as const;

/** The coin's all-time high from its daily history: one cached read per pool per coin, shared by every caller. */
export function useAllTimeHigh(coinType: string, source: ChartSource, dependencies: MarketDataDependencies, enabled = false) {
  const { data } = useQuery({
    queryKey: allTimeHighKey(coinType),
    enabled: enabled && !!source.curvePoolKey,
    queryFn: async () => {
      const now = Date.now();
      return lifetimeHigh(await readChartSnapshot(source, LIFETIME, dependencies, now), now);
    },
    ...LIFETIME_CACHE,
  }, useAppQueryClient());
  return data ?? null;
}

/**
 * The same high for a chart of one venue pool with no curve (a sale's live pool), read with that chart's own pool
 * reader and shared under the same key, which the header reads and raises. Null for no coin.
 *
 * The key names the coin, not the reader: a coin's page charts either its curve (`useAllTimeHigh`) or a sale's live
 * pool, never both, so one reader fills it. A page that ever charts both must split the key first.
 */
export function usePoolAllTimeHigh(coinType: string | null, poolKey: string, charted: boolean, read: (controls: ChartControls, signal: AbortSignal) => Promise<ChartPoolRead & Readonly<{ readAt: number }>>) {
  // The lifetime read waits for the chart's first answer, so a pool the market read does not know is asked once;
  // a range switch, which empties the chart's read until it lands, keeps the line.
  const [answered, setAnswered] = useState(charted);
  if (charted && !answered) setAnswered(true);
  const { data } = useQuery({
    queryKey: allTimeHighKey(coinType),
    enabled: coinType !== null && answered,
    queryFn: async ({ signal }) => {
      const pool = await read(LIFETIME, signal);
      return lifetimeHigh({ pools: [[poolKey, pool]] }, pool.readAt);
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
 * The same for the high in dollars, from the trades that arrive while the chart is open. Each counts at the quote
 * coin's rate as it arrives, in dollars per quote atom. A later tick of that rate is no trade and raises nothing.
 */
export function useRaiseDollarHigh(coinType: string | null, trade: CandleTrade | null, quoteUsd: number | null) {
  const client = useAppQueryClient();
  const price = trade?.trade.price ?? null;
  const raise = useEffectEvent(() => {
    if (!coinType || !price || !quoteUsd) return;
    const key = allTimeHighKey(coinType);
    const known = client.getQueryData<LifetimeHigh | null>(key);
    const usd = Number(price) * quoteUsd;
    if (known?.usd && usd > known.usd) client.setQueryData(key, { ...known, usd });
  });
  const cursor = trade?.trade.cursor;
  useEffect(() => {
    if (cursor) raise();
  }, [cursor]);
}

/** The lifetime high CoinChart read, for the chart's ATH line. */
export const AllTimeHigh = createContext<LifetimeHigh | null>(null);
