"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { PRICE_OPEN_WINDOWS, PRICE_WINDOW_MS, socialPricesPath, socialPricesResponseSchema, type SocialPriceHistory, type SocialPricesResponse } from "@blast/core/web/contracts/prices.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";

import { useCoinPriceCurrency, type CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { priceCoversHeader, type ChartPriceRead, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useSharedLifetimeUsd } from "#web/components/launchpad/chart/use-all-time-high.ts";
import { statsAfterRead, streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { useCoinOpenedAt } from "#web/components/presale-pages/coin-opened-at.tsx";
import { moveChipPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { marketRetryDelay, readMarketWithCooldown, retryMarketRead } from "#web/components/social/coin-home/market-refresh.ts";
import { publicJson, publicReadSignal } from "#web/components/social/public-json.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readOnReturn } from "#web/lib/query/polling.ts";
import { leadingDay, type DayMove } from "./day-move.ts";
import { dayOpenServes, OPENS_SERVE_MS, useServingClock } from "./day-open.ts";
import { readAsOf } from "./read-as-of.ts";

/** One coin's opening prices, for the period tiles under its chart. Two points: the tiles draw no line. */
export function coinOpensQuery(coinType: string) {
  return queryOptions({
    queryKey: queryKeys.prices.opens(coinType),
    // A busy server's own wait is kept, as the coin's other reads keep it.
    queryFn: ({ client, queryKey, signal }): Promise<OpensRead> => readMarketWithCooldown(client.getQueryCache().find({ queryKey, exact: true }), async () => {
      const answer = await publicJson(socialPricesPath({ coins: [coinType], points: 2, opens: true }), "The prices", socialPricesResponseSchema, { signal: publicReadSignal(signal) });
      return { clockMs: answer.clock_ms, asOf: answer.as_of, price: answer.prices[0] ?? null };
    }),
    staleTime: PUBLIC_STALE_MS,
    retry: retryMarketRead,
    retryDelay: marketRetryDelay,
    refetchInterval: moveChipPoll(),
    // Opening prices roll with the minute: after a longer absence the tiles measure from none until this read.
    refetchOnWindowFocus: (query) => Date.now() - query.state.dataUpdatedAt >= OPENS_SERVE_MS && readOnReturn(query),
  });
}

type PriceOpenWindow = (typeof PRICE_OPEN_WINDOWS)[number];
export type OpensRead = Readonly<{ clockMs: number; asOf: SocialPricesResponse["as_of"]; price: SocialPriceHistory | null }>;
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
function leads({ close, asOfMs }: LiveUsd, { asOf, clockMs, price }: OpensRead): boolean {
  return close.provenance.checkpoint === null ? asOfMs >= (price?.price_as_of_ms ?? clockMs) : priceCoversHeader(close, asOf.checkpoint);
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

/** The newest price the stream has told of, in dollars: its last trade, or the frame that counted since. */
function streamedUsd(frame: LiveCoinStats | null, live: LiveUsd | null, decimals: number | null | undefined, quoteDecimals: number | undefined): string | null {
  if (!frame || (live?.close.provenance.checkpoint ?? -1) >= frame.checkpoint) return live?.usd ?? null;
  if (frame.price === null || !frame.quoteUsd?.rate || decimals == null || quoteDecimals === undefined) return null;
  return poolPrices(decimals, quoteDecimals, frame.quoteUsd.rate).price(frame.price);
}

/** The read tells of a trade that neither the stream's last frame nor its last price has: its five minutes end before it. */
function readPasses(read: OpensRead | undefined, frame: LiveCoinStats | null, live: LiveUsd | null, decimals: number | null | undefined, quoteDecimals: number | undefined): boolean {
  if (!read || (live && leads(live, read)) || (read.asOf.checkpoint ?? -1) <= (frame?.checkpoint ?? -1)) return false;
  return Math.abs(changeBps(read.price?.price_usd ?? null, streamedUsd(frame, live, decimals, quoteDecimals)) ?? Infinity) > SAME_PRICE_BPS;
}

/** The read's own day. One that ended says none, but still stands before the older ones it stood before. */
function dayOfRead(read: OpensRead | undefined, serves: boolean, now: string | null, live: LiveUsd | null): DayMove | undefined {
  if (!read) return undefined;
  // An answer can come without its opening prices (their read gave up): the price a day before it came with the price itself.
  const open = read.price?.opens ? read.price.opens["24h"] : read.price?.price_24h_usd;
  return {
    bps: serves ? changeBps(now, open ?? null) : null, answer: read.asOf.checkpoint,
    price: (live && leads(live, read) && live.close.provenance.checkpoint) || read.asOf.checkpoint,
  };
}

/** The chart's first price in dollars per whole coin: undefined while it is read, null without one. */
function useFirstPrice(coinType: string | null, decimals: number | null | undefined): string | null | undefined {
  const perAtom = useSharedLifetimeUsd(coinType, "firstUsd");
  if (perAtom === undefined) return undefined;
  return perAtom && decimals != null ? (perAtom * 10 ** decimals).toFixed(FIRST_PRICE_DIGITS) : null;
}

/** Past the longest time between two of their reads (`moveChipPoll`), so that the tiles never go empty in between: 144 s, and up to 45 s that an answer waits in a cache. The page's own day (`lastDay`) and a stream frame newer than the read serve as long, or the tiles would go back to the read. */
export const TILE_OPENS_MS = 240_000;

const FIVE_MINUTES_MS = 300_000;
/** Two reads of one price differ by less, each with its own dollar rate. */
const SAME_PRICE_BPS = 50;

/** The opening prices read, and whether they still serve: they age with the clock, so one whose refresh failed, or that is too old, is not measured against. */
function useOpens(coinType: string | null, enabled: boolean, live: LiveUsd | null) {
  const { data, dataUpdatedAt, isPending, isFetching, isError } = useQuery({ ...coinOpensQuery(coinType ?? ""), enabled: enabled && coinType !== null }, useAppQueryClient());
  const now = useServingClock(enabled);
  const serves = data !== undefined && !isError
    && dayOpenServes({ until: data.clockMs, priceAsOf: live?.asOfMs, readAt: readAsOf(dataUpdatedAt, data.asOf), now, forMs: TILE_OPENS_MS });
  return { data, serves, now, reading: isPending || (!serves && isFetching) };
}

/**
 * A coin's move over each period under its chart, the same for a curve, a graduated sale and a listed coin.
 * `day` is the header's 24h move, so the two never disagree. Once the header's time is over, `lastDay` is that move for as
 * long as these tiles serve, and `leadingDay` picks between it and their own read. A stream frame newer than the read leads it, and `hour` is
 * the page's own 1h move, for a read that does not serve. "All" compares with the price the chart opens at.
 * A move is undefined while it is read, and null when it could not be.
 */
export function useCoinReturns({ coinType, decimals, quoteDecimals, enabled = true, day, lastDay, hour, stats, latest = stats, live, launchedMs }: Readonly<{
  coinType: string | null; decimals: number | null | undefined; quoteDecimals?: number; enabled?: boolean; day: number | null | undefined; lastDay?: DayMove; hour?: number | null;
  /** `latest`: the newest frame whatever the reads have: only the stream knows the last five minutes. */
  stats: LiveCoinStats | null; latest?: LiveCoinStats | null; live: LiveUsd | null; launchedMs?: number | null;
}>): CoinReturns {
  const openedAt = useCoinOpenedAt();
  const currency = useCoinPriceCurrency();
  const { data, serves, now: clock, reading } = useOpens(coinType, enabled, live);
  const first = useFirstPrice(coinType, decimals);
  const lastOpens = data?.price?.opens;
  const opens = serves ? lastOpens : undefined;
  const now = priceNow(data, !serves, live);
  const move = (open: string | null | undefined) => changeBps(now, open ?? null);
  const newer = statsAfterRead(stats, data?.asOf.checkpoint ?? null);
  const sent = (window: "5m" | "1h" | "6h", frame = newer, forMs = TILE_OPENS_MS) => streamedMove(frame, frame?.windows[window].changeBps, live?.close ?? null, currency, clock, forMs);
  const known: Partial<Record<PriceOpenWindow, number | null>> = {
    "1h": sent("1h") ?? move(opens?.["1h"]) ?? hour, "6h": sent("6h"), "24h": day ?? leadingDay(lastDay, dayOfRead(data, serves, now, live))?.bps,
  };
  const missing = reading ? undefined : null;
  const settled = (bps: number | null | undefined) => bps ?? missing;
  // The last read says which periods began before the coin had a price, even once a refresh fails; before any read, its launch does.
  const early = (window: PriceOpenWindow) => lastOpens ? lastOpens[window] === null : launchedMs != null && openedAt - launchedMs < PRICE_WINDOW_MS[window];
  return {
    ...Object.fromEntries(PRICE_OPEN_WINDOWS.map((window) => [window, settled(known[window] ?? move(opens?.[window]))])),
    // Only the stream has it, and it lasts no longer than itself.
    "5m": settled(readPasses(data, latest, live, decimals, quoteDecimals) ? null : sent("5m", latest, FIVE_MINUTES_MS)),
    all: first === undefined ? undefined : settled(move(first)),
    // A young coin's header shows its move since launch, which is no 1D.
    before: PRICE_OPEN_WINDOWS.filter((window) => early(window) && (window === "24h" || known[window] == null)),
  };
}
