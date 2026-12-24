"use client";

import { createContext, useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { servedUsd } from "@blast/core/lib/format.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { readSizedTrades, type SizedTradesPage, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { useLaunchWallet } from "#web/components/launchpad/activity/wallet-trades.tsx";
import type { WalletLabel } from "#web/components/launchpad/activity/wallet-labels.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { PublicError } from "#web/lib/errors.ts";
import { retryDelay, retryOnce } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { ChartCoin } from "./chart-coin.ts";
import { clearsMinimum, type MinTradeSize } from "./marker-filter.ts";
import type { PersonTrade } from "./people-bubbles.ts";

/** Where the chart's coin keeps its trades. `pools` are the chart's own: a trade there was paid in the chart's quote coin. */
export type TradesFrom = Readonly<{ source: TradeSource; expected: ExpectedDeployment | null; pools: readonly string[] }>;
export const ChartTradesFrom = createContext<TradesFrom | null>(null);

/** A full page (about 1.35 KB a trade) must stay under the 256 KB the server shares between readers. */
const SIZED_TRADES = 150;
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

/**
 * The coin's newest trades of `min` dollars or more, read once when the chart opens or the size changes: the live
 * stream brings the ones after it. One public answer per coin and size, the same for every viewer.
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
  return {
    trades: reading ? data?.trades : undefined,
    /** How far back `trades` is complete: null at the coin's first trade, undefined until this size has answered. */
    reachMs: reading && !isPlaceholderData ? data?.reachMs : undefined,
    pending: reading && isPending,
    failed: reading && isError && !data,
  };
}

/** The read's trades as the chart marks them. A trade on another pool may be paid in another coin, so only its dollars are kept. */
export function sizedPersonTrades({ trades }: Pick<SizedTradesPage, "trades">, deployer: string | null, pools: readonly string[]): PersonTrade[] {
  return trades.flatMap((trade): PersonTrade[] => {
    if (!trade.trader || trade.coinSwapAlternate) return [];
    const labels: WalletLabel[] = [];
    if (trade.trader === deployer) labels.push("deployer");
    if (trade.whale) labels.push("whale");
    return [{
      id: trade.cursor, address: trade.trader, timestampMs: trade.timestampMs, side: trade.side, labels,
      usd: trade.volumeUsd === null ? null : servedUsd(trade.volumeUsd, trade.quoteAmount),
      quote: pools.includes(trade.poolKey) ? trade.quoteAmount : null, meme: trade.memeAmount,
    }];
  });
}

/** `held` with the tape's trades of `min` or more, newest first: a tape holds only the coin's newest rows and rolls past them. */
export function keepSizedTrades(held: readonly PersonTrade[], tape: readonly PersonTrade[], min: MinTradeSize): readonly PersonTrade[] {
  const known = new Set(held.map(trade => trade.id));
  const fresh = tape.filter(trade => !known.has(trade.id) && clearsMinimum(trade, min));
  if (!fresh.length) return held;
  return [...fresh, ...held].sort((a, b) => b.timestampMs - a.timestampMs).slice(0, KEPT_TRADES);
}

function useKeptTrades(tape: readonly PersonTrade[], min: MinTradeSize, from: TradesFrom | null) {
  const [kept, setKept] = useState(() => ({ from, min, tape, trades: keepSizedTrades(NO_TRADES, tape, min) }));
  const same = kept.from === from && kept.min === min;
  if (!same || kept.tape !== tape) {
    setKept({ from, min, tape, trades: keepSizedTrades(same ? kept.trades : NO_TRADES, tape, min) });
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
 */
export function useWiderTrades(tape: readonly PersonTrade[], min: MinTradeSize, enabled: boolean) {
  const from = useContext(ChartTradesFrom);
  const deployer = useLaunchWallet();
  const { trades: read, reachMs, failed } = useSizedTrades(from, min, enabled);
  const kept = useKeptTrades(tape, min, from);
  const trades = useMemo(() => {
    if (!enabled || !from) return tape;
    const older = read ? sizedPersonTrades({ trades: read }, deployer, from.pools) : NO_TRADES;
    return [...new Map([...older, ...kept, ...tape].map(trade => [trade.id, trade])).values()];
  }, [enabled, from, tape, kept, read, deployer]);
  const sinceMs = Math.max(reachMs ?? 0, heldSince(tape, kept, failed));
  return { trades, sinceMs: enabled && sinceMs > 0 ? sinceMs : null };
}
