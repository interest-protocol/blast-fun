"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { PRICE_OPEN_WINDOWS, PRICE_WINDOW_MS, socialPricesPath, socialPricesResponseSchema, type SocialPriceHistory, type SocialPricesResponse } from "@blast/core/web/contracts/prices.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { HOME_WINDOW_MS } from "@blast/core/web/contracts/home.ts";

import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { useSharedLifetimeUsd } from "#web/components/launchpad/chart/use-all-time-high.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { useCoinOpenedAt } from "#web/components/presale-pages/coin-opened-at.tsx";
import { moveChipPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { marketRetryDelay, readMarketWithCooldown, retryMarketRead } from "#web/components/social/coin-home/market-refresh.ts";
import { publicJson, publicReadSignal } from "#web/components/social/public-json.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readOnReturn } from "#web/lib/query/polling.ts";
import { frameMove, leadingMove, periodMove, type PeriodMove } from "./day-move.ts";
import { dayOpenServes, OPENS_SERVE_MS, useServingClock } from "./day-open.ts";
import { readAsOf } from "./read-as-of.ts";
import { inPeriod, type ShownPrice } from "./shown-price.ts";

type PriceOpenWindow = (typeof PRICE_OPEN_WINDOWS)[number];
/** `held`: the last opening prices that came, where this answer came without them. */
export type OpensRead = Readonly<{ clockMs: number; asOf: SocialPricesResponse["as_of"]; price: SocialPriceHistory | null; held?: HeldOpens | undefined }>;
type HeldOpens = Readonly<{ clockMs: number; asOf: OpensRead["asOf"]; opens: NonNullable<SocialPriceHistory["opens"]> }>;

/** An answer can come without its opening prices (their read gave up): those of the answer before it stay, with their own time, and end with it. */
function holdOpens(old: OpensRead | undefined, next: OpensRead): OpensRead {
  if (!old || next.price?.opens) return next;
  const held = old.price?.opens ? { clockMs: old.clockMs, asOf: old.asOf, opens: old.price.opens } : old.held;
  return held ? { ...next, held } : next;
}

/** One coin's opening prices, for the period tiles under its chart. Two points: the tiles draw no line. */
export function coinOpensQuery(coinType: string) {
  return queryOptions({
    queryKey: queryKeys.prices.opens(coinType),
    // A busy server's own wait is kept, as the coin's other reads keep it.
    queryFn: ({ client, queryKey, signal }): Promise<OpensRead> => readMarketWithCooldown(client.getQueryCache().find({ queryKey, exact: true }), async () => {
      const answer = await publicJson(socialPricesPath({ coins: [coinType], points: 2, opens: true }), "The prices", socialPricesResponseSchema, { signal: publicReadSignal(signal) });
      return { clockMs: answer.clock_ms, asOf: answer.as_of, price: answer.prices[0] ?? null };
    }),
    structuralSharing: (old, next) => holdOpens(old as OpensRead | undefined, next as OpensRead),
    staleTime: PUBLIC_STALE_MS,
    retry: retryMarketRead,
    retryDelay: marketRetryDelay,
    refetchInterval: moveChipPoll(),
    // Opening prices roll with the minute: after a longer absence the tiles measure from none until this read.
    refetchOnWindowFocus: (query) => Date.now() - query.state.dataUpdatedAt >= OPENS_SERVE_MS && readOnReturn(query),
  });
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

/** Where a period's opening price came from: the last answer, or the one before it that it is held from. */
type OpensSource = Readonly<{ clockMs: number; asOf: OpensRead["asOf"]; open: string | null }>;

/** The day has a second source: the price a day before the answer comes with the price itself. An answer without the opening price still says when the period began: held ones measure no price from before that. */
function openOf(data: OpensRead, window: PriceOpenWindow, shown: ShownPrice | null): OpensSource {
  const own = data.price?.opens ? data.price.opens[window] : (window === "24h" ? data.price?.price_24h_usd : null) ?? undefined;
  const held = own === undefined && inPeriod(shown, data.clockMs - PRICE_WINDOW_MS[window]) ? data.held : undefined;
  return held ? { ...held, open: held.opens[window] } : { clockMs: data.clockMs, asOf: data.asOf, open: own ?? null };
}

/** The opening prices read, and whether they still serve: they age with the clock, so one whose refresh failed, or that is too old, is not measured against. */
function useOpens(coinType: string | null, enabled: boolean, shown: ShownPrice | null) {
  const { data, dataUpdatedAt, isPending, isFetching, isError } = useQuery({ ...coinOpensQuery(coinType ?? ""), enabled: enabled && coinType !== null }, useAppQueryClient());
  const now = useServingClock(enabled);
  const serves = ({ clockMs, asOf }: Pick<OpensSource, "clockMs" | "asOf">, priceAsOf?: number) => data !== undefined && !isError
    && dayOpenServes({ until: clockMs, priceAsOf, readAt: readAsOf(dataUpdatedAt, data.asOf) - Math.max(0, data.asOf.timestamp_ms - asOf.timestamp_ms), now, forMs: TILE_OPENS_MS });
  const current = data !== undefined && serves(data, shown?.asOfMs);
  return { data, serves, current, now, reading: isPending || (!current && isFetching) };
}

/**
 * A coin's move over each period under its chart, the same for a curve, a graduated sale and a listed coin.
 * Each is measured at the price on screen (`shown`), so a trade or a new dollar rate moves them all without a request; without
 * one, at the read's own price while its refresh works.
 * The newest opening price the page has leads (`leadingMove`), also where it says no move: of these tiles' read, of a stream
 * frame, or of the page's own answers (`lastDay` and `hour`, which serve as long as these tiles). While the header has a day
 * of its own it shows the day from here, so the two never disagree. `beganMs`: when the coin's prices began, as far as the page
 * knows. "All" compares with the price the chart opens at.
 * A move is undefined while it is read, and null when it could not be.
 */
export function useCoinReturns({ coinType, decimals, enabled = true, lastDay, hour, stats, shown, launchedMs, beganMs }: Readonly<{
  coinType: string | null; decimals: number | null | undefined; enabled?: boolean; lastDay?: PeriodMove | undefined; hour?: PeriodMove | undefined;
  stats: LiveCoinStats | null; shown: ShownPrice | null; launchedMs?: number | null; beganMs?: number | null;
}>): CoinReturns {
  const openedAt = useCoinOpenedAt();
  const { data, serves, current, now: clock, reading } = useOpens(coinType, enabled, shown);
  const first = useFirstPrice(coinType, decimals);
  const now = shown ? shown.usd : readPrice(data, current);
  const own = (window: PriceOpenWindow) => {
    if (!data) return undefined;
    const from = openOf(data, window, shown);
    return periodMove({ fromMs: from.clockMs - PRICE_WINDOW_MS[window], open: from.open, bps: null, usd: data.price?.price_usd ?? null,
      answer: from.asOf.checkpoint, price: data.asOf.checkpoint, serves: (at) => serves(from, at), beganMs }, shown);
  };
  const sent = (window: "1h" | "6h") => frameMove(stats, stats?.windows[window].changeBps, PRICE_WINDOW_MS[window], shown, clock, TILE_OPENS_MS);
  const moves: Record<PriceOpenWindow, number | null | undefined> = {
    "1h": leadingMove(own("1h"), hour, sent("1h"))?.bps,
    "6h": leadingMove(own("6h"), sent("6h"))?.bps,
    "24h": leadingMove(lastDay, own("24h"))?.bps,
    "7d": own("7d")?.bps, "30d": own("30d")?.bps,
  };
  const missing = reading ? undefined : null;
  const lastOpens = data?.price?.opens ?? data?.held?.opens;
  // The last read says which periods began before the coin had a price, even once a refresh fails; before any read, its launch does.
  const early = (window: PriceOpenWindow) => lastOpens ? lastOpens[window] === null : launchedMs != null && openedAt - launchedMs < PRICE_WINDOW_MS[window];
  return {
    "5m": frameMove(stats, stats?.windows["5m"].changeBps, HOME_WINDOW_MS["5m"], shown, clock, HOME_WINDOW_MS["5m"])?.bps ?? null,
    ...Object.fromEntries(PRICE_OPEN_WINDOWS.map((window) => [window, moves[window] ?? missing])),
    all: changeBps(now, first ?? null) ?? (first === undefined ? undefined : missing),
    // A young coin's header shows its move since launch, which is no 1D.
    before: PRICE_OPEN_WINDOWS.filter((window) => early(window) && (moves[window] == null || (window === "24h" && beganMs != null && openedAt - beganMs < PRICE_WINDOW_MS[window]))),
  };
}
