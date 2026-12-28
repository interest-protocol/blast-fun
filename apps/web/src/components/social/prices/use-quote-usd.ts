"use client";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { CREATE_QUOTE_TYPE, createQuoteOf, quotePriceType } from "@blast/core/web/contracts/create.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { PRICE_MAX_POINTS, type SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { launchPriceSource, poolLaunchPrices } from "@blast/core/modules/social/launch/quote-price.ts";

import { coinKey, tabMarketStream, type MarketStreamSubscription } from "#web/components/launchpad/market-stream-hub.ts";
import { MAX_PRICE_LAG_MS, type StreamPriceFrame } from "#web/components/launchpad/stream-prices.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSharedRead } from "#web/lib/query/use-shared-read.ts";
import { priceQuery } from "./price-client.ts";

/**
 * A quote coin's rate on the tab's stream: its latest dollar price, whether that price is still inside the
 * freshness limit, and whether the stream is live. `held`: the hub ends the price, so it outlives a short drop.
 * `late`: the hub ended it for lack of live data, and it only stands in. `away`: it is from before the tab was away.
 * `asOfMs`: when that price was published.
 */
type StreamedRate = Readonly<{ usd: string | null; asOfMs?: number; fresh: boolean; live: boolean; held?: boolean; removed?: boolean; late?: boolean; away?: boolean }>;

type Entry = {
  readers: number;
  rate: StreamedRate;
  notify: Set<() => void>;
  subscription: MarketStreamSubscription | undefined;
  expiry: ReturnType<typeof setTimeout> | null;
  /** When a late rate ends. */
  until: number;
  /** The tab is shown again: a late rate has at least its whole time from then. */
  shown: () => void;
};

const NONE: StreamedRate = { usd: null, fresh: false, live: false };
const entries = new Map<string, Entry>();

function publish(entry: Entry, rate: StreamedRate): void {
  if (rate.removed === entry.rate.removed && rate.late === entry.rate.late && rate.away === entry.rate.away && rate.held === entry.rate.held && rate.usd === entry.rate.usd && rate.asOfMs === entry.rate.asOfMs && rate.fresh === entry.rate.fresh && rate.live === entry.rate.live) return;
  entry.rate = rate;
  for (const notify of entry.notify) notify();
}

/** How long a streamed price stays a rate: the poll's freshness rule, so an old price is no rate. */
function freshFor(asOfMs: number): number {
  return Math.min(PORTFOLIO_PRICE_MAX_AGE_MS, asOfMs + PORTFOLIO_PRICE_MAX_AGE_MS - Date.now());
}

function clear(entry: Entry, removed = false): void {
  if (entry.expiry) clearTimeout(entry.expiry);
  entry.expiry = null;
  publish(entry, { live: entry.rate.live, usd: null, fresh: false, ...(removed && { removed }) });
}

/**
 * The tab went too long without live data. The last rate stands in for the read, which is out of reach too, so
 * the page keeps its dollar view, marked as delayed, until the app's limit for a price: `left` ms from now. A tab
 * shown after longer than that still gets as long as its pool price does (`ChartStream`), so neither blanks first.
 * A removed rate stays removed.
 */
function lapse(entry: Entry, left: number): void {
  if (entry.rate.removed) return;
  if (left <= 0) {
    clear(entry);
    return;
  }
  if (entry.expiry) clearTimeout(entry.expiry);
  entry.until = Date.now() + left;
  // Nobody reads a hidden tab, and its return wants the last rate (`shown`).
  entry.expiry = setTimeout(() => { if (document.visibilityState !== "hidden") clear(entry); }, left);
  publish(entry, { live: entry.rate.live, usd: entry.rate.usd, asOfMs: entry.rate.asOfMs, fresh: false, late: true });
}

/** The hub owns checkpoint deadlines. Only a legacy quote, with no deadline, uses the local timer, and its last rate stands in as long as a lapsed one's. */
function takePrice(entry: Entry, coin: string, { prices, removed, lapsed, carried, checkpoint_ms }: StreamPriceFrame): void {
  if (removed?.includes(coin)) {
    clear(entry, true);
    return;
  }
  if (lapsed?.includes(coin)) {
    // USDC has par to fall back to.
    lapse(entry, checkpoint_ms === undefined || coin === coinKey(CREATE_QUOTE_TYPE) ? 0 : Math.max(MAX_PRICE_LAG_MS, freshFor(checkpoint_ms)));
    return;
  }
  const price = prices.find((each) => each.coin_type === coin);
  if (!price || !(Number(price.usd_price) > 0)) return;
  const left = price.fresh_until_ms === undefined ? freshFor(price.as_of_ms) : null;
  if (left !== null && left <= 0) return;
  if (entry.expiry) clearTimeout(entry.expiry);
  entry.expiry = left === null ? null : setTimeout(() => lapse(entry, MAX_PRICE_LAG_MS), left);
  publish(entry, { live: entry.rate.live, usd: price.usd_price, asOfMs: price.as_of_ms, fresh: true, ...(left === null && { held: true }), ...(carried && { away: true }) });
}

function open(coin: string): Entry {
  const entry: Entry = { readers: 0, rate: NONE, notify: new Set(), subscription: undefined, expiry: null, until: 0,
    shown: () => { if (entry.rate.late && document.visibilityState !== "hidden") lapse(entry, Math.max(MAX_PRICE_LAG_MS, entry.until - Date.now())); } };
  document.addEventListener("visibilitychange", entry.shown);
  entry.subscription = tabMarketStream()?.subscribe({
    pools: [],
    priceCoins: [coin],
    expected: null,
    listener: {
      // A new price ends `away`, and so does `live`, which waits for this socket's own answer.
      state: (state) => publish(entry, { ...entry.rate, live: state === "live", away: state === "paused" || (state !== "live" && entry.rate.away) }),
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
    document.removeEventListener("visibilitychange", entry.shown);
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

/** The stream's price while it is current; the read rests only then. */
function currentRate(rate: StreamedRate): string | null {
  return (rate.live || rate.held) && rate.fresh ? rate.usd : null;
}

/** The read's price while it is inside the freshness limit. */
function freshRead(price: string | null | undefined, isStale: boolean): string | null {
  return !isStale && price && Number(price) > 0 ? price : null;
}

/**
 * One rule for a live page: the stream's fresh rate, else the read, else the last streamed rate, else par for
 * USDC. A page off the stream uses par for USDC and the read for SUI. Each with its own time, and whether it is a last
 * streamed rate that only stands in for one the tab lost (`late`).
 */
function chooseRate(atPar: boolean, liveUsdc: boolean, streamed: StreamedRate, read: Readonly<{ price: string | null; asOfMs: number | null }>): Pick<QuoteUsdState, "rate" | "rateAsOf" | "late"> {
  if (atPar) return { rate: "1", rateAsOf: null, late: false };
  if (streamed.usd !== null && (currentRate(streamed) !== null || read.price === null)) {
    return { rate: streamed.usd, rateAsOf: streamed.asOfMs ?? null, late: streamed.late === true || streamed.away === true };
  }
  if (streamed.removed) return { rate: null, rateAsOf: null, late: false };
  return read.price === null ? { rate: liveUsdc ? "1" : null, rateAsOf: null, late: false } : { rate: read.price, rateAsOf: read.asOfMs, late: false };
}

function rateFreshness(asOf: number | null | undefined, updatedAt: number): number {
  if (asOf == null || asOf > updatedAt) return 0;
  return Math.max(0, asOf + PORTFOLIO_PRICE_MAX_AGE_MS - updatedAt);
}

const rateQuery = (type: string) => queryOptions({
  ...priceQuery({ kind: "coin", id: type, window: "1h" }),
  staleTime: ({ state }) => rateFreshness(state.data?.price_as_of_ms, state.dataUpdatedAt),
});

/** Starts the read of a rate that a coin page asks for as it opens: its chart waits for the rate as much as for its candles. */
export function warmQuoteUsd(client: QueryClient, quoteType: string): void {
  void client.prefetchQuery(rateQuery(quotePriceType(quoteType)));
}

/** The live rate as the tab holds it now, by the rule of a live page. This never reads it or joins its stream: null until someone else has. */
export function useHeldQuoteUsd(quoteType: string): string | null {
  const type = quotePriceType(quoteType);
  return useSharedRead<SocialPriceHistory | null, string | null>(rateQuery(type).queryKey, (state) => {
    const { data, dataUpdatedAt = 0 } = state ?? {};
    const isStale = dataUpdatedAt + rateFreshness(data?.price_as_of_ms, dataUpdatedAt) <= Date.now();
    const streamed = entries.get((createQuoteOf(type) && coinKey(type)) ?? "")?.rate;
    return chooseRate(false, type === CREATE_QUOTE_TYPE, streamed ?? NONE, { price: freshRead(data?.price_usd, isStale), asOfMs: data?.price_as_of_ms ?? null }).rate;
  });
}

/** The read's fresh price, and whether this mount's own read is on the way: the first, or a refetch of a stale cached one. */
function useFallbackRead(type: string | null, enabled: boolean): Readonly<{ price: string | null; asOfMs: number | null; pending: boolean }> {
  const hydrated = useHydrated();
  const { data, dataUpdatedAt, isStale, isFetching, isFetchedAfterMount } = useQuery({
    ...rateQuery(type ?? ""),
    enabled: !!type && enabled,
    notifyOnChangeProps: ["data", "dataUpdatedAt", "isStale", "isFetching", "isFetchedAfterMount"],
    refetchInterval: (query) => pollInterval(PORTFOLIO_PRICE_MAX_AGE_MS / 2, query),
  }, useAppQueryClient());
  // Only the mount's read holds USD: once it answers, a later poll never makes a fallen-back page pending again (a poll that
  // brings a rate does restore the trader's USD choice).
  // A paused (offline) read is not fetching, so it is not pending either.
  // The server and hydration use the seed's read time. The browser owns freshness after hydration.
  const stale = hydrated ? isStale : rateFreshness(data?.price_as_of_ms, dataUpdatedAt) === 0;
  return { price: freshRead(data?.price_usd, stale), asOfMs: data?.price_as_of_ms ?? null, pending: !!type && enabled && isFetching && !isFetchedAfterMount };
}

/**
 * A quote coin's dollar rate, and whether it is still being read: a page can hold its dollar view instead of showing
 * the quote coin first. `late`: the rate only stands in for one the tab lost, so mark it and price no order with it.
 * `rateAsOf`: when the rate was published, null where nothing says so.
 */
export type QuoteUsdState = Readonly<{ rate: string | null; rateAsOf: number | null; pending: boolean; late: boolean }>;

/**
 * Current FX. Display values use USDC at par by default. `live` (a coin page, whose numbers move with
 * its stream) follows the quote coin's `prices` entry on the tab's stream instead: SUI, and USDC from
 * Pyth, so a pool price times the rate moves on each tick. Only Create's quote coins stream, one
 * subscription each per tab. A confirmed removal clears every stand-in until a price returns. Otherwise the read
 * runs whenever the stream has no fresh rate; while it has no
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
  const read = useFallbackRead(type, !atPar && !streamed.removed && !currentRate(streamed));
  const chosen = chooseRate(atPar, live && par, streamed, read);
  const rated = useRatedBefore(type, chosen.rate);
  return { ...chosen, pending: chosen.rate === null && read.pending && !rated };
}

/**
 * A mount that has had a rate is not waiting when it loses it: a poll after a cached rate goes stale is not the
 * mount's read, even though no read has answered since mount.
 */
function useRatedBefore(type: string | null, rate: string | null): boolean {
  const [ratedType, setRatedType] = useState<string | null>(null);
  if (rate !== null && type !== null && ratedType !== type) setRatedType(type);
  return ratedType === type;
}

/** Launch sizes and the 500-SUI minimum share one price snapshot per coin.
 * Only pool quotes need history. Pyth quotes reuse the normal current USD read.
 */
export function useLaunchQuote(quoteType: string | null) {
  const type = quoteType ? quotePriceType(quoteType) : null;
  const source = type ? launchPriceSource(type) : null;
  const enabled = !!type && source !== "par";
  const { data, dataUpdatedAt, isFetching, isError, isStale } = useQuery({
    ...priceQuery({ kind: "coin", id: type ?? "", ...(source === "pool"
      ? { window: "7d", points: PRICE_MAX_POINTS }
      : { window: "1h" }) }),
    enabled,
    staleTime: ({ state }) => Math.min(60_000, rateFreshness(state.data?.price_as_of_ms, state.dataUpdatedAt)),
    refetchOnWindowFocus: false,
    retry: 2,
  }, useAppQueryClient());
  const prices = useMemo(() => {
    if (source === "par") return { rate: "1", floorRate: "1" };
    if (!enabled || isError || !data || !rateFreshness(data.price_as_of_ms, dataUpdatedAt)) return null;
    if (source === "pool") return poolLaunchPrices(data);
    const rate = freshRead(data.price_usd, false);
    return { rate, floorRate: rate };
  }, [source, enabled, data, dataUpdatedAt, isError]);
  const pending = enabled && isFetching;
  if (!prices || pending || (enabled && isStale)) return { rate: null, floorRate: null, pending };
  return { ...prices, pending };
}
