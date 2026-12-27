"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { PRICE_OPEN_WINDOWS, PRICE_WINDOW_MS, type SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";

import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { priceCoversHeader, type ChartPriceRead, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useSharedLifetimeUsd } from "#web/components/launchpad/chart/use-all-time-high.ts";
import { statsAfterRead, streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { useCoinOpenedAt } from "#web/components/presale-pages/coin-opened-at.tsx";
import { moveChipPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { PUBLIC_STALE_MS, QueryTransientError } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readOnReturn } from "#web/lib/query/polling.ts";
import { dayOpenServes, OPENS_SERVE_MS, readAsOf, useServingClock } from "./day-open.ts";
import { fetchPrices } from "./price-client.ts";

/** One coin's opening prices, for the period tiles under its chart. Two points: the tiles draw no line. */
export function coinOpensQuery(coinType: string) {
  return queryOptions({
    queryKey: queryKeys.prices.opens(coinType),
    queryFn: async ({ signal }): Promise<OpensRead> => {
      const answer = await fetchPrices({ coins: [coinType], points: 2, opens: true }, signal);
      if (answer === null) throw new QueryTransientError("The prices did not answer.");
      return { clockMs: answer.clock_ms, checkpoint: answer.as_of.checkpoint, lagMs: answer.as_of.lag_ms, price: answer.prices[0] ?? null };
    },
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: moveChipPoll(),
    // Opening prices roll with the clock: after a longer absence the tiles measure from none until this read.
    refetchOnWindowFocus: readOnReturn,
  });
}

type PriceOpenWindow = (typeof PRICE_OPEN_WINDOWS)[number];
type OpensRead = Readonly<{ clockMs: number; checkpoint: number; lagMs: number; price: SocialPriceHistory | null }>;
type LiveUsd = Readonly<{ usd: string; close: ChartPriceUpdate; asOfMs: number }>;

/** The pool's last close in dollars, or null while its price or its quote's rate is not confirmed. */
export function liveUsdPrice(units: Readonly<{ memeDecimals: number; quoteDecimals: number }> | null, currency: Pick<CoinPriceCurrency, "rate" | "late"> | null | undefined, read: ChartPriceRead | null): LiveUsd | null {
  const rate = currency?.late ? null : currency?.rate;
  const asOfMs = read?.provenance.timestampMs;
  if (!units || !rate || read?.price == null || read.behindFence || asOfMs == null) return null;
  const prices = poolPrices(units.memeDecimals, units.quoteDecimals, rate);
  return prices.usd ? { usd: prices.price(read.price), close: read, asOfMs } : null;
}

/** Whether the live close is at least as new as the read. */
function leads({ close, asOfMs }: LiveUsd, { checkpoint, clockMs, price }: OpensRead): boolean {
  return close.provenance.checkpoint === null ? asOfMs >= (price?.price_as_of_ms ?? clockMs) : priceCoversHeader(close, checkpoint);
}

/**
 * The price now: the live close unless the read is newer, so a trade moves every tile without a request. The price of a
 * read whose refresh failed, or that is too old, is no longer now.
 */
function priceNow(read: OpensRead | undefined, failed: boolean, live: LiveUsd | null): string | null {
  if (live && (!read || leads(live, read))) return live.usd;
  return failed ? null : read?.price?.price_usd ?? null;
}

/** Digits enough for the dollars of the cheapest coin's first price. */
const FIRST_PRICE_DIGITS = 24;

/** The chart's first price in dollars per whole coin: undefined while it is read, null without one. */
function useFirstPrice(coinType: string | null, decimals: number | null | undefined): string | null | undefined {
  const perAtom = useSharedLifetimeUsd(coinType, "firstUsd");
  if (perAtom === undefined) return undefined;
  return perAtom && decimals != null ? (perAtom * 10 ** decimals).toFixed(FIRST_PRICE_DIGITS) : null;
}

/** The opening prices read, and whether they still serve: they age with the clock, so one whose refresh failed, or that is too old, is not measured against. */
function useOpens(coinType: string | null, enabled: boolean, live: LiveUsd | null) {
  const { data, dataUpdatedAt, isPending, isFetching, isError } = useQuery({ ...coinOpensQuery(coinType ?? ""), enabled: enabled && coinType !== null }, useAppQueryClient());
  const now = useServingClock(enabled);
  const serves = data !== undefined && !isError
    && dayOpenServes({ until: data.clockMs + OPENS_SERVE_MS, priceAsOf: live?.asOfMs, readAt: readAsOf(dataUpdatedAt, { lag_ms: data.lagMs }), now });
  return { data, serves, now, reading: isPending || (!serves && isFetching) };
}

/**
 * A coin's move over each period under its chart, the same for a curve, a graduated sale and a listed coin.
 * `day` is the header's 24h move, so the two never disagree; a stream frame newer than the read leads it, and `hour` is
 * the page's own 1h move, for a read that does not serve. "All" compares with the price the chart opens at.
 * A move is undefined while it is read, and null when it could not be.
 */
export function useCoinReturns({ coinType, decimals, enabled = true, day, hour, stats, live, launchedMs }: Readonly<{
  coinType: string | null; decimals: number | null | undefined; enabled?: boolean; day: number | null | undefined; hour?: number | null;
  stats: LiveCoinStats | null; live: LiveUsd | null; launchedMs?: number | null;
}>): CoinReturns {
  const openedAt = useCoinOpenedAt();
  const { data, serves, now: clock, reading } = useOpens(coinType, enabled, live);
  const first = useFirstPrice(coinType, decimals);
  const lastOpens = data?.price?.opens;
  const opens = serves ? lastOpens : undefined;
  const now = priceNow(data, !serves, live);
  const move = (open: string | null | undefined) => changeBps(now, open ?? null);
  const newer = statsAfterRead(stats, data?.checkpoint ?? null);
  const sent = (window: "1h" | "6h") => streamedMove(newer, newer?.windows[window].changeBps, live?.close ?? null, clock);
  const known: Partial<Record<PriceOpenWindow, number | null>> = {
    "1h": sent("1h") ?? move(opens?.["1h"]) ?? hour, "6h": sent("6h"), "24h": day,
  };
  const missing = reading ? undefined : null;
  // The last read says which periods began before the coin had a price, even once a refresh fails; before any read, its launch does.
  const early = (window: PriceOpenWindow) => lastOpens ? lastOpens[window] === null : launchedMs != null && openedAt - launchedMs < PRICE_WINDOW_MS[window];
  return {
    ...Object.fromEntries(PRICE_OPEN_WINDOWS.map((window) => [window, known[window] ?? move(opens?.[window]) ?? missing])),
    all: move(first) ?? (first === undefined ? undefined : missing),
    // A young coin's header shows its move since launch, which is no 1D.
    before: PRICE_OPEN_WINDOWS.filter((window) => early(window) && (window === "24h" || known[window] == null)),
  };
}
