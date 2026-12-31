"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { PRICE_OPEN_WINDOWS, PRICE_WINDOW_MS, socialPricesPath, socialPricesResponseSchema, type SocialPriceHistory, type SocialPricesResponse } from "@blast/core/web/contracts/prices.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { HOME_WINDOW_MS } from "@blast/core/web/contracts/home.ts";

import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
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
import { leadingDay, measuredAt, type DayMove } from "./day-move.ts";
import { dayOpenServes, OPENS_SERVE_MS, useServingClock } from "./day-open.ts";
import { readAsOf } from "./read-as-of.ts";
import { inPeriod, moveAt, type ShownPrice } from "./shown-price.ts";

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

/** The page's own hour, for tiles whose read has none: when it began, its move, the price that was measured at and the one the hour opened at. `serves`: whether that opening price is good for a price of then. */
export type HourMove = Readonly<{ fromMs: number; bps: number | null; usd: string | null; open: string | null; serves: (priceAsOf?: number) => boolean }>;

/** That hour at the price on screen, from its exact opening price where there is one. */
function hourAt(hour: HourMove | undefined, shown: ShownPrice | null): number | null | undefined {
  if (hour && !inPeriod(shown, hour.fromMs)) return null;
  if (!hour || !shown || hour.open === null) return hour && moveAt(shown, hour.bps, hour.usd);
  return hour.serves(shown.asOfMs) ? changeBps(shown.usd, hour.open) : null;
}

/** The price of a read that serves. A trade or a rate that comes later is on screen. */
const readPrice = (read: OpensRead | undefined, serves: boolean) => serves ? read?.price?.price_usd ?? null : null;

/** Digits enough for the dollars of the cheapest coin's first price. */
const FIRST_PRICE_DIGITS = 24;

/** The chart's first price in dollars per whole coin: undefined while it is read, null without one. */
function useFirstPrice(coinType: string | null, decimals: number | null | undefined): string | null | undefined {
  const perAtom = useSharedLifetimeUsd(coinType, "firstUsd");
  if (perAtom === undefined) return undefined;
  return perAtom && decimals != null ? (perAtom * 10 ** decimals).toFixed(FIRST_PRICE_DIGITS) : null;
}

/** Past the longest time between two of their reads (`moveChipPoll`), so that the tiles never go empty in between: 144 s, and up to 45 s that an answer waits in a cache. The page's own day (`lastDay`) and a stream frame newer than the read serve as long, or the tiles would go back to the read. */
export const TILE_OPENS_MS = 240_000;

/** The opening prices read, and whether they still serve: they age with the clock, so one whose refresh failed, or that is too old, is not measured against. */
function useOpens(coinType: string | null, enabled: boolean, shown: ShownPrice | null) {
  const { data, dataUpdatedAt, isPending, isFetching, isError } = useQuery({ ...coinOpensQuery(coinType ?? ""), enabled: enabled && coinType !== null }, useAppQueryClient());
  const now = useServingClock(enabled);
  const serves = data !== undefined && !isError
    && dayOpenServes({ until: data.clockMs, priceAsOf: shown?.asOfMs, readAt: readAsOf(dataUpdatedAt, data.asOf), now, forMs: TILE_OPENS_MS });
  return { data, serves, now, reading: isPending || (!serves && isFetching) };
}

/**
 * A coin's move over each period under its chart, the same for a curve, a graduated sale and a listed coin.
 * Each is measured at the price on screen (`shown`), so a trade or a new dollar rate moves them all without a request; without
 * one, at the read's own price while its refresh works.
 * `day` is the header's 24h move, so the two never disagree. Once the header's time is over, `lastDay` is that move for as
 * long as these tiles serve, and `leadingDay` picks between it and their own read. A stream frame newer than the read leads it, and `hour` is
 * the page's own hour (`hourAt`), for a read without one that serves. "All" compares with the price the chart opens at.
 * A move is undefined while it is read, and null when it could not be.
 */
export function useCoinReturns({ coinType, decimals, enabled = true, day, lastDay, hour, stats, shown, launchedMs }: Readonly<{
  coinType: string | null; decimals: number | null | undefined; enabled?: boolean; day: number | null | undefined; lastDay?: DayMove; hour?: HourMove;
  stats: LiveCoinStats | null; shown: ShownPrice | null; launchedMs?: number | null;
}>): CoinReturns {
  const openedAt = useCoinOpenedAt();
  const { data, serves, now: clock, reading } = useOpens(coinType, enabled, shown);
  const first = useFirstPrice(coinType, decimals);
  const lastOpens = data?.price?.opens;
  const opens = serves ? lastOpens : undefined;
  const now = shown ? shown.usd : readPrice(data, serves);
  const move = (window: PriceOpenWindow, open: string | null | undefined) => data && inPeriod(shown, data.clockMs - PRICE_WINDOW_MS[window]) ? changeBps(now, open ?? null) : null;
  const newer = statsAfterRead(stats, data?.asOf.checkpoint ?? null);
  const sent = (window: "1h" | "6h") => streamedMove(newer, newer?.windows[window].changeBps, PRICE_WINDOW_MS[window], shown, clock, TILE_OPENS_MS);
  // An answer can come without its opening prices (their read gave up): the price a day before it came with the price itself.
  const dayOpen = lastOpens ? lastOpens["24h"] : data?.price?.price_24h_usd;
  // One that ended says no day, but still stands before the older ones it stood before.
  const ownDay: DayMove | undefined = data && {
    bps: serves ? move("24h", dayOpen) : null, answer: data.asOf.checkpoint, price: measuredAt(shown, data.asOf.checkpoint),
  };
  const known: Partial<Record<PriceOpenWindow, number | null>> = {
    "1h": sent("1h") ?? move("1h", opens?.["1h"]) ?? hourAt(hour, shown), "6h": sent("6h"), "24h": day ?? leadingDay(lastDay, ownDay)?.bps,
  };
  const missing = reading ? undefined : null;
  // The last read says which periods began before the coin had a price, even once a refresh fails; before any read, its launch does.
  const early = (window: PriceOpenWindow) => lastOpens ? lastOpens[window] === null : launchedMs != null && openedAt - launchedMs < PRICE_WINDOW_MS[window];
  return {
    "5m": streamedMove(stats, stats?.windows["5m"].changeBps, HOME_WINDOW_MS["5m"], shown, clock, HOME_WINDOW_MS["5m"]),
    ...Object.fromEntries(PRICE_OPEN_WINDOWS.map((window) => [window, known[window] ?? move(window, opens?.[window]) ?? missing])),
    all: changeBps(now, first ?? null) ?? (first === undefined ? undefined : missing),
    // A young coin's header shows its move since launch, which is no 1D.
    before: PRICE_OPEN_WINDOWS.filter((window) => early(window) && (window === "24h" || known[window] == null)),
  };
}
