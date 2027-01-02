"use client";

import { createContext, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { servedUsd } from "@blast/core/lib/format.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { SIZED_TRADES } from "@blast/core/modules/launchpad-contract/trade-sizes.ts";
import { readSizedTrades, type SizedTradesPage, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { useLaunchWallet, useTradesListed } from "#web/components/launchpad/activity/wallet-trades.tsx";
import type { WalletLabel } from "#web/components/launchpad/activity/wallet-labels.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { PublicError } from "#web/lib/errors.ts";
import { retryDelay, retryOnce } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { ChartCoin } from "./chart-coin.ts";
import { clearsMinimum, type MinTradeSize } from "./marker-filter.ts";
import { dollarsNow, type PersonTrade } from "./people-bubbles.ts";

/** Where the chart's coin keeps its trades. `pools` are the chart's own: a trade there was paid in the chart's quote coin. */
export type TradesFrom = Readonly<{ source: TradeSource; expected: ExpectedDeployment | null; pools: readonly string[] }>;
export const ChartTradesFrom = createContext<TradesFrom | null>(null);

type CoinTrade = SizedTradesPage["trades"][number];
const NONE_HEARD: readonly CoinTrade[] = [];
/** The trades heard since the chart opened, newest first, where the page has no trade list to bring them (`useHeardTrades`). */
export const ChartHeardTrades = createContext(NONE_HEARD);

/** Live trades kept past the tape at most: far more than the chart has room to draw. */
const KEPT_TRADES = 500;
const NO_TRADES: readonly PersonTrade[] = [];

async function loadSizedTrades({ source, expected }: TradesFrom, min: MinTradeSize, signal: AbortSignal): Promise<SizedTradesPage> {
  const message = "Older trades unavailable";
  const read = await readIndexedPool(message, signal, market =>
    readSizedTrades(source, { limit: SIZED_TRADES, minUsd: min || undefined }, { ...market, expected }));
  if (read.status === "unavailable" || read.data.kind === "refused") throw new PublicError(message, { code: "service_unavailable" });
  return read.data.value;
}

function sourceKey(from: TradesFrom | null): string | null {
  if (!from) return null;
  return "coinType" in from.source ? from.source.coinType : from.source.poolKey;
}

/** Reads again when the tab's market stream comes back, if the read is stale by then: trades passed while it was away. */
export function useRereadAfterGap(coin: string | null, isStale: boolean, refetch: (options: { cancelRefetch: boolean }) => unknown) {
  const recovered = useEffectEvent(() => {
    if (isStale) void refetch({ cancelRefetch: false });
  });
  useEffect(() => {
    if (!coin) return;
    let interrupted = false;
    const stop = tabMarketStream()?.observe(coin, {
      trade: () => {},
      live: live => {
        if (live && interrupted) recovered();
        interrupted = !live;
      },
    });
    return () => stop?.();
  }, [coin]);
}

/** Reads again when the coin gets another pool, as it does when it graduates. `pools` is null while nothing is read. */
function useRereadOnNewPool(pools: string | null, refetch: (options: { cancelRefetch: boolean }) => unknown) {
  const known = useRef(pools);
  useEffect(() => {
    if (pools === null || pools === known.current) return;
    const before = known.current;
    known.current = pools;
    if (before !== null) void refetch({ cancelRefetch: false });
  }, [pools, refetch]);
}

const sizeOf = ({ volumeUsd }: CoinTrade) => volumeUsd === null ? Infinity : Number(volumeUsd);
const newestFirst = (a: CoinTrade, b: CoinTrade) => compareEventCursors(b.cursor, a.cursor);

/**
 * `held` with the trades it lacks, newest first: after a lost connection the stream may bring one again. Past twice the
 * cap the smallest go, never a big one: the chart draws the biggest first, and nobody can read a dropped one again.
 */
export function addHeardTrades(held: readonly CoinTrade[], heard: readonly CoinTrade[]): readonly CoinTrade[] {
  const known = new Set(held.map(trade => trade.cursor));
  const fresh = [...new Map(heard.map(trade => [trade.cursor, trade])).values()].filter(trade => !known.has(trade.cursor));
  if (!fresh.length) return held;
  const trades = [...fresh, ...held].sort(newestFirst);
  return trades.length <= 2 * KEPT_TRADES ? trades : trades.sort((a, b) => sizeOf(b) - sizeOf(a) || newestFirst(a, b)).slice(0, KEPT_TRADES).sort(newestFirst);
}

/**
 * The trades of the chart's coin as the tab's market stream brings them, for a page without a trade list (Trade). The
 * chart already streams its pools and `observe` never adds one, so this asks for nothing. It belongs above the plot,
 * which starts again for another candle size.
 */
export function useHeardTrades(from: TradesFrom | null): readonly CoinTrade[] {
  const coinType = useContext(ChartCoin);
  const coin = useTradesListed() ? null : coinType;
  const [heard, setHeard] = useState({ coin, trades: NONE_HEARD });
  useEffect(() => {
    const hub = coin ? tabMarketStream() : null;
    if (!hub || !coin) return;
    let waiting: CoinTrade[] = [];
    let frame = 0;
    // A burst is drawn once per frame.
    const add = () => {
      const trades = waiting;
      waiting = [];
      frame = 0;
      setHeard(held => {
        const before = held.coin === coin ? held.trades : NONE_HEARD;
        const after = addHeardTrades(before, trades);
        return after === before && held.coin === coin ? held : { coin, trades: after };
      });
    };
    const stop = hub.observe(coin, {
      live: () => {},
      trade: ({ poolKey, trade }) => {
        waiting.push({ ...trade, poolKey });
        if (frame === 0) frame = requestAnimationFrame(add);
      },
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [coin]);
  const pool = from && "poolKey" in from.source ? from.source.poolKey : null;
  return useMemo(() => {
    if (heard.coin !== coin) return NONE_HEARD;
    return pool === null ? heard.trades : heard.trades.filter(trade => trade.poolKey === pool);
  }, [heard, coin, pool]);
}

/**
 * The coin's newest trades of `min` dollars or more, read when the chart opens, the size changes or the coin graduates:
 * the live stream brings the ones after it. One public answer per coin and size, the same for every viewer.
 */
export function useSizedTrades(from: TradesFrom | null, min: MinTradeSize, enabled: boolean) {
  const reading = enabled && from !== null;
  const source = sourceKey(from);
  const { data, isPending, isError, isStale, isPlaceholderData, refetch } = useQuery({
    queryKey: [...queryKeys.public, "chart-trades", source, from?.expected, min],
    enabled: reading,
    queryFn: ({ signal }) => loadSizedTrades(from!, min, signal),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: retryOnce,
    retryDelay,
    // The trades on screen stay while another size of the same coin loads.
    placeholderData: (held, query) => query?.queryKey.at(-3) === source ? held : undefined,
  }, useAppQueryClient());
  const coin = useContext(ChartCoin);
  useRereadAfterGap(reading ? coin : null, isStale, refetch);
  useRereadOnNewPool(reading ? from.pools.join() : null, refetch);
  return {
    trades: reading ? data?.trades : undefined,
    /** How far back `trades` is complete: null at the coin's first trade, undefined until this size has answered. */
    reachMs: reading && !isPlaceholderData ? data?.reachMs : undefined,
    pending: reading && isPending,
    /** This size has not answered yet, though another's trades may stand in for it. */
    waiting: reading && (isPending || isPlaceholderData),
    failed: reading && isError && !data,
  };
}

/** The chart's quote coin: its decimals and its price now. */
type QuoteRate = Readonly<{ decimals: number | null; usd: string | null }>;

/**
 * The read's trades as the chart marks them, sized as the tape's are (`personTrades`): a trade served without dollars
 * takes the quote coin's price now, but the deployer's stays unknown. A trade on another pool may be paid in another
 * coin, so only its dollars are kept.
 */
export function sizedPersonTrades({ trades }: Pick<SizedTradesPage, "trades">, deployer: string | null, pools: readonly string[], rate: QuoteRate): PersonTrade[] {
  const charted = new Set(pools);
  return trades.flatMap((trade): PersonTrade[] => {
    if (!trade.trader || trade.coinSwapAlternate) return [];
    const labels: WalletLabel[] = [];
    if (trade.trader === deployer) labels.push("deployer");
    if (trade.whale) labels.push("whale");
    const quote = charted.has(trade.poolKey) ? trade.quoteAmount : null;
    let usd: number | null = null;
    if (trade.volumeUsd !== null) usd = servedUsd(trade.volumeUsd, trade.quoteAmount);
    else if (trade.trader !== deployer) usd = dollarsNow(quote, rate.decimals, rate.usd);
    return [{ id: trade.cursor, address: trade.trader, timestampMs: trade.timestampMs, side: trade.side, usd, labels, quote, meme: trade.memeAmount }];
  });
}

/** `held` with the tape's trades of `min` or more, newest first: a tape holds only the coin's newest rows and rolls past
 * them. One that came with a name in place of a wallet is not kept: nothing would say any more that the name stands. */
export function keepSizedTrades(held: readonly PersonTrade[], tape: readonly PersonTrade[], min: MinTradeSize): readonly PersonTrade[] {
  const known = new Set(held.map(trade => trade.id));
  const fresh = tape.filter(trade => trade.address !== null && !known.has(trade.id) && clearsMinimum(trade, min));
  if (!fresh.length) return held;
  return [...fresh, ...held].sort((a, b) => b.timestampMs - a.timestampMs).slice(0, KEPT_TRADES);
}

/** The live trades of `coin` and `min` so far. Its pools may change: a coin that graduates keeps its curve's trades. */
function useKeptTrades(tape: readonly PersonTrade[], min: MinTradeSize, coin: string | null) {
  const [kept, setKept] = useState(() => ({ coin, min, tape, trades: keepSizedTrades(NO_TRADES, tape, min) }));
  const same = kept.coin === coin && kept.min === min;
  if (!same || kept.tape !== tape) {
    setKept({ coin, min, tape, trades: keepSizedTrades(same ? kept.trades : NO_TRADES, tape, min) });
  }
  return same ? kept.trades : NO_TRADES;
}

/** Where the marks begin when the read cannot say: at the tape's end without it, or at the oldest live trade kept once their cap is full. */
function heldSince(tape: readonly PersonTrade[], kept: readonly PersonTrade[], failed: boolean): number {
  if (failed) return tape.at(-1)?.timestampMs ?? 0;
  if (kept.length === KEPT_TRADES) return kept.at(-1)!.timestampMs;
  return 0;
}

/**
 * The tape with every earlier trade of `min` or more that the coin's list reaches, so a big trade keeps its mark for as
 * long as the chart shows its candle. A trade the tape holds keeps the tape's row, which knows its trader's name.
 * `sinceMs` is where those marks begin; null when they go back to the first trade, or nothing has answered yet.
 * `waiting`: earlier trades of this size may still come.
 */
export function useWiderTrades(tape: readonly PersonTrade[], min: MinTradeSize, enabled: boolean, { decimals, usd }: QuoteRate) {
  const from = useContext(ChartTradesFrom);
  const coin = useContext(ChartCoin);
  const deployer = useLaunchWallet();
  const { trades: read, reachMs, failed, waiting } = useSizedTrades(from, min, enabled);
  const kept = useKeptTrades(tape, min, coin ?? sourceKey(from));
  // Only a list with an unpriced trade follows the live rate: any other would be drawn again on every tick for nothing.
  const rate = read?.some(trade => trade.volumeUsd === null) ? usd : null;
  const trades = useMemo(() => {
    if (!enabled || !from) return tape;
    const older = read ? sizedPersonTrades({ trades: read }, deployer, from.pools, { decimals, usd: rate }) : NO_TRADES;
    return [...new Map([...older, ...kept, ...tape].map(trade => [trade.id, trade])).values()];
  }, [enabled, from, tape, kept, read, deployer, decimals, rate]);
  const sinceMs = Math.max(reachMs ?? 0, heldSince(tape, kept, failed));
  return { trades, waiting, sinceMs: enabled && sinceMs > 0 ? sinceMs : null };
}
