"use client";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { CREATE_QUOTE_TYPE, createQuoteOf, quotePriceType } from "@blast/core/web/contracts/create.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { PRICE_MAX_POINTS, PRICE_WINDOW_MS } from "@blast/core/web/contracts/prices.ts";
import { priceMedian } from "@blast/core/modules/social/prices/median.ts";
import type { DisplayPriceFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";

import { coinKey, tabMarketStream, type MarketStreamSubscription } from "#web/components/launchpad/market-stream-hub.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { priceQuery } from "./price-client.ts";

/**
 * A quote coin's rate on the tab's stream: its latest dollar price, whether that price is still inside the
 * freshness limit, and whether the stream is live.
 */
type StreamedRate = Readonly<{ usd: string | null; fresh: boolean; live: boolean }>;

type Entry = {
  readers: number;
  rate: StreamedRate;
  notify: Set<() => void>;
  subscription: MarketStreamSubscription | undefined;
  expiry: ReturnType<typeof setTimeout> | null;
};

const NONE: StreamedRate = { usd: null, fresh: false, live: false };
const entries = new Map<string, Entry>();

function publish(entry: Entry, rate: StreamedRate): void {
  if (rate.usd === entry.rate.usd && rate.fresh === entry.rate.fresh && rate.live === entry.rate.live) return;
  entry.rate = rate;
  for (const notify of entry.notify) notify();
}

/** How long a streamed price stays a rate: the poll's freshness rule, so an old price is no rate. */
function freshFor(asOfMs: number): number {
  return Math.min(PORTFOLIO_PRICE_MAX_AGE_MS, asOfMs + PORTFOLIO_PRICE_MAX_AGE_MS - Date.now());
}

/** Takes the coin's price from a frame; it ages out unless a newer one comes, and stays as the last streamed stand-in. */
function takePrice(entry: Entry, coin: string, { prices }: DisplayPriceFrame): void {
  const price = prices.find((each) => each.coin_type === coin);
  if (!price || !(Number(price.usd_price) > 0)) return;
  const left = freshFor(price.as_of_ms);
  if (left <= 0) return;
  if (entry.expiry) clearTimeout(entry.expiry);
  entry.expiry = setTimeout(() => publish(entry, { ...entry.rate, fresh: false }), left);
  publish(entry, { ...entry.rate, usd: price.usd_price, fresh: true });
}

function open(coin: string): Entry {
  const entry: Entry = { readers: 0, rate: NONE, notify: new Set(), subscription: undefined, expiry: null };
  entry.subscription = tabMarketStream()?.subscribe({
    pools: [],
    priceCoins: [coin],
    expected: null,
    listener: {
      state: (state) => publish(entry, { ...entry.rate, live: state === "live" }),
      prices: (frame) => takePrice(entry, coin, frame),
    },
  });
  entries.set(coin, entry);
  return entry;
}

/** One hub subscription per quote coin for the whole tab, however many screens read its rate. */
function join(coin: string, notify: () => void): () => void {
  const entry = entries.get(coin) ?? open(coin);
  entry.readers += 1;
  entry.notify.add(notify);
  return () => {
    entry.notify.delete(notify);
    entry.readers -= 1;
    if (entry.readers > 0) return;
    if (entry.expiry) clearTimeout(entry.expiry);
    entry.subscription?.stop();
    entries.delete(coin);
  };
}

function useStreamedRate(coin: string | null): StreamedRate {
  const subscribe = useCallback((notify: () => void) => (coin ? join(coin, notify) : () => {}), [coin]);
  return useSyncExternalStore(
    subscribe,
    () => (coin ? entries.get(coin)?.rate ?? NONE : NONE),
    () => NONE,
  );
}

/** The stream's price while it is live and fresh; the read rests only then. */
function currentRate(rate: StreamedRate): string | null {
  return rate.live && rate.fresh ? rate.usd : null;
}

/** The read's price while it is inside the freshness limit. */
function freshRead(price: string | null | undefined, isStale: boolean): string | null {
  return !isStale && price && Number(price) > 0 ? price : null;
}

/**
 * One rule for a live page: the stream's fresh rate, else the read, else the last streamed rate, else par for
 * USDC. A page off the stream uses par for USDC and the read for SUI.
 */
function chooseRate(atPar: boolean, liveUsdc: boolean, streamed: StreamedRate, read: string | null): string | null {
  if (atPar) return "1";
  return currentRate(streamed) ?? read ?? streamed.usd ?? (liveUsdc ? "1" : null);
}

function rateFreshness(asOf: number | null | undefined, updatedAt: number): number {
  if (asOf == null || asOf > updatedAt) return 0;
  return Math.max(0, asOf + PORTFOLIO_PRICE_MAX_AGE_MS - updatedAt);
}

/** The read's fresh price, and whether this mount's own read is on the way: the first, or a refetch of a stale cached one. */
function useFallbackRead(type: string | null, enabled: boolean): Readonly<{ price: string | null; pending: boolean }> {
  const hydrated = useHydrated();
  const { data, dataUpdatedAt, isStale, isFetching, isFetchedAfterMount } = useQuery({
    ...priceQuery({ kind: "coin", id: type ?? "", window: "1h" }),
    enabled: !!type && enabled,
    staleTime: ({ state }) => rateFreshness(state.data?.price_as_of_ms, state.dataUpdatedAt),
    notifyOnChangeProps: ["data", "dataUpdatedAt", "isStale", "isFetching", "isFetchedAfterMount"],
    refetchInterval: (query) => pollInterval(PORTFOLIO_PRICE_MAX_AGE_MS / 2, query),
  }, useAppQueryClient());
  // Only the mount's read holds USD: once it answers, a later poll never makes a fallen-back page pending again (a poll that
  // brings a rate does restore the trader's USD choice).
  // A paused (offline) read is not fetching, so it is not pending either.
  // The server and hydration use the seed's read time. The browser owns freshness after hydration.
  const stale = hydrated ? isStale : rateFreshness(data?.price_as_of_ms, dataUpdatedAt) === 0;
  return { price: freshRead(data?.price_usd, stale), pending: !!type && enabled && isFetching && !isFetchedAfterMount };
}

/** A quote coin's dollar rate, and whether it is still being read: a page can hold its dollar view instead of showing the quote coin first. */
export type QuoteUsdState = Readonly<{ rate: string | null; pending: boolean }>;

/**
 * Current FX. Display values use USDC at par by default. `live` (a coin page, whose numbers move with
 * its stream) follows the quote coin's `prices` entry on the tab's stream instead: SUI, and USDC from
 * Pyth, so a pool price times the rate moves on each tick. Only Create's quote coins stream, one
 * subscription each per tab. The 60 s read runs whenever the stream has no fresh rate; while it has no
 * price either, the last streamed rate stands in, and USDC falls back to par only when neither exists.
 */
export function useQuoteUsd(quoteType: string | null, options: Readonly<{ live?: boolean }> = {}): string | null {
  return useQuoteUsdState(quoteType, options).rate;
}

/**
 * The rate with its pending state. With no rate, `pending` holds while this mount's own read is on the way; a failed,
 * empty or stale answer ends it with no rate, so the page falls back to the quote coin, and later polls never reopen it.
 * Once the mount has had a rate, losing it falls back at once too.
 */
export function useQuoteUsdState(quoteType: string | null, { live = false }: Readonly<{ live?: boolean }> = {}): QuoteUsdState {
  const type = quoteType ? quotePriceType(quoteType) : null;
  const par = type === CREATE_QUOTE_TYPE;
  const atPar = par && !live;
  const streamed = useStreamedRate(live && type && createQuoteOf(type) ? coinKey(type) : null);
  const read = useFallbackRead(type, !atPar && !currentRate(streamed));
  const rate = chooseRate(atPar, live && par, streamed, read.price);
  // A mount that has had a rate is not waiting when it loses it: a poll after a cached rate goes stale is not the
  // mount's read, even though no read has answered since mount.
  const [ratedType, setRatedType] = useState<string | null>(null);
  if (rate !== null && type !== null && ratedType !== type) setRatedType(type);
  return { rate, pending: rate === null && read.pending && ratedType !== type };
}

/** The window the middle price is taken over. A day, so a spike needs half of one to move it. */
const MEDIAN_WINDOW = "24h";

/**
 * How long one middle price is reused. A day's middle moves by the hour at
 * most, and the figures it feeds are typed once, so the 10 s a live price is
 * reused for would buy nothing and cost a 288-point read each time. One read a
 * minute per raise coin, whatever the form does in between.
 */
const MEDIAN_REUSE_MS = 60_000;

/**
 * A quote coin's middle price over the last day, with how many prices it came
 * from and how much of the day they span (`priceMedian`).
 */
export type QuoteUsdMedianState = Readonly<{ rate: string | null; pending: boolean; points: number; coverage: number }>;

/**
 * The middle of a quote coin's price over the last day, for the two figures a
 * launch fixes for its whole life — its starting liquidity and raise target —
 * and the raise floor they are checked against. The price now is what the
 * last trade said, and a meme quote coin can move 40% in an hour; a launch
 * sized off a spike is wrong for good, and the creator cannot tell.
 *
 * It asks for `PRICE_MAX_POINTS`, not the sparkline's 60: the server keeps
 * only the buckets on its step, so 60 points over a day keeps the ones landing
 * on a 25-minute boundary, and a bucket with no trade has no row — a thinly
 * traded coin would come back with a handful of prices and a middle of nothing.
 *
 * **No rate is a real answer.** Too few prices, or prices covering too little
 * of the day, give null, and the caller says so rather than reaching for the
 * price now — falling back to spot is the thing this replaces. The one
 * exception is the quote coin held at par, whose middle is par: it has no
 * volatility to resist, and that is the same `atPar` rule the rest of this
 * file prices it by, not a coin singled out by name.
 *
 * Every reader of one coin shares this query, so a launch's default amounts
 * and its raise floor are taken from one answer and cannot disagree.
 */
export function useQuoteUsdMedian(quoteType: string | null): QuoteUsdMedianState {
  const type = quoteType ? quotePriceType(quoteType) : null;
  const { data, isFetching, isFetchedAfterMount } = useQuery({
    ...priceQuery({ kind: "coin", id: type ?? "", window: MEDIAN_WINDOW, points: PRICE_MAX_POINTS }),
    enabled: !!type,
    staleTime: MEDIAN_REUSE_MS,
    refetchOnWindowFocus: false,
    // The shared read keeps nothing on a failure (`retry: false`), and this one holds a line that claims we
    // have no price for the coin. A 429, a 5xx or a mount while offline is not that, so it is tried again,
    // and the caller keeps this mounted while the fields are empty so reconnecting reads it once more.
    retry: 2,
    notifyOnChangeProps: ["data", "isFetching", "isFetchedAfterMount"],
  }, useAppQueryClient());
  const median = useMemo(() => (data ? priceMedian(data.points, PRICE_WINDOW_MS[MEDIAN_WINDOW]) : null), [data]);
  const pending = !!type && isFetching && !isFetchedAfterMount;
  // A read that answered with too thin a day leaves par at par; nothing else gets a stand-in.
  if (median === null && type === CREATE_QUOTE_TYPE && !pending) return { rate: "1", pending: false, points: 0, coverage: 0 };
  return { rate: median?.usd ?? null, pending, points: median?.points ?? 0, coverage: median?.coverage ?? 0 };
}
