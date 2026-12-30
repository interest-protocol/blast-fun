"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { normalizeStructTag } from "@mysten/sui/utils";
import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { divideExact, exactAtoms, exactDecimal, exactText, multiplyExact, unitsAt, type Exact } from "@blast/core/web/exact-amount.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { fetchWalletTrades } from "#web/components/social/profile/wallet-trades.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { MarketCapSupply } from "../chart/chart-market-cap.ts";
import { executionUsd } from "../chart/last-trade-usd.ts";
import { filledAt } from "./trade-worth.ts";
import type { TradeRowFacts } from "./TradeRow.tsx";

type Fill = WalletTrades["trades"][number];
export type Totals = NonNullable<WalletTrades["summary"]>;

/** One wallet's public page, read again each minute: who they are, what they hold and what they made. Offline it fails, and is not waited for. */
export function useWalletPage(address: string) {
  const hidden = useHidesOwn()(address);
  const read = useQuery({ ...walletPageQuery(address), enabled: !hidden, networkMode: "always" }, useAppQueryClient());
  return { hidden, pending: !hidden && read.isPending, page: hidden || read.isError ? undefined : read.data, updatedAt: read.dataUpdatedAt, refetch: read.refetch };
}

type FillPages = InfiniteData<WalletTrades, string | null>;

/** The newest page put over the ones already read. Where the two do not meet, trades are missing between them and the list starts again. */
export function withNewest(kept: FillPages, newest: WalletTrades): FillPages {
  const known = new Set(kept.pages.flatMap(page => page.trades.map(fill => fill.id)));
  const fresh = newest.trades.filter(fill => !known.has(fill.id)), [first, ...older] = kept.pages;
  if (!first || (known.size > 0 && fresh.length === newest.trades.length)) return { pages: [newest], pageParams: [null] };
  return { ...kept, pages: [{ ...newest, trades: [...fresh, ...first.trades], next: known.size ? first.next : newest.next }, ...older] };
}

/**
 * Every trade Blast has for this wallet in this coin, newest first, with the totals over all of them. Each time the
 * wallet's page is read again the newest trades are too, so what it holds and what it sold tell one story. One page
 * is read, however many are open.
 */
export function useWalletFills(address: string, coin: string | null) {
  const type = coin && normalizeStructTag(coin), client = useAppQueryClient();
  const queryKey = useMemo(() => ["coin-wallet-fills", type, address], [type, address]);
  const read = useInfiniteQuery({
    queryKey,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchWalletTrades(address, pageParam, signal, undefined, type!),
    getNextPageParam: page => page.next,
    enabled: type !== null,
    gcTime: 0, staleTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, networkMode: "always",
  }, client);
  const readNewest = useCallback(async () => {
    if (!client.getQueryData(queryKey) || client.isFetching({ queryKey, exact: true })) return;
    // A failed one is asked for again with the next minute's page.
    const newest = await fetchWalletTrades(address, null, AbortSignal.timeout(15_000), undefined, type!).catch(() => null);
    if (newest) client.setQueryData<FillPages>(queryKey, kept => kept && withNewest(kept, newest));
  }, [client, queryKey, address, type]);
  const { updatedAt } = useWalletPage(address), seen = useRef(0);
  useEffect(() => {
    if (seen.current && updatedAt !== seen.current) void readNewest();
    seen.current = updatedAt;
  }, [updatedAt, readNewest]);
  const pages = read.data?.pages;
  const fills = useMemo(() => [...new Map(pages?.flatMap(page => page.trades).map(fill => [fill.id, fill])).values()], [pages]);
  return { read, fills, totals: pages?.[0]?.summary };
}

const fillUsd = (fill: Fill) => executionUsd(fill.usd_value ?? undefined, fill.quote_type, exactAtoms(fill.quote_atoms, fill.quote_decimals));

export function fillFacts(fill: Fill, address: string, supply: MarketCapSupply | null | undefined, explorer: TradeRowFacts["explorer"]): TradeRowFacts {
  const usd = fillUsd(fill), coins = exactAtoms(fill.coin_atoms, fill.decimals);
  return {
    position: fill.id, side: fill.kind === "trade_buy" ? "buy" : "sell", timestampMs: Number(fill.timestamp_ms),
    value: usd ? readableUsd(usd) : "—", usd, at: usd && coins?.n ? filledAt(exactDecimal(usd)!, coins, supply) : null, did: null,
    coins: { atoms: fill.coin_atoms, decimals: fill.decimals, symbol: fill.symbol },
    paid: fill.quote_atoms ? { atoms: fill.quote_atoms, decimals: fill.quote_decimals, symbol: fill.quote_symbol ?? fill.quote_type.split("::").at(-1)! } : null,
    profile: null, wallet: address, digest: fill.digest, explorer, gross: fill.settlement === "gross",
  };
}

/** Dollars per whole coin over one side's trades, exact; null while any part is not known. */
export function averageUsd(total: Totals[number] | undefined) {
  const usd = exactDecimal(total?.usd_value), coins = exactAtoms(total?.coin_atoms, total?.decimals ?? null);
  const price = usd && coins?.n ? divideExact(usd, coins) : null;
  return price && { price: exactText(price), usd: usd!, coins: coins! };
}

type LiveCap = Readonly<{ usd: string; atoms: bigint | string }>;

/** What a balance is worth at the price on the page now, and the wallet's profit moved by as much as that price has. */
function atLivePrice(balance: string, value: string | null, pnl: string | null, live: LiveCap) {
  const cap = exactDecimal(live.usd), supply = exactAtoms(live.atoms, 0), held = exactAtoms(balance, 0), then = exactDecimal(value);
  const now = cap && held && supply?.n ? divideExact(multiplyExact(cap, held), supply) : null;
  const made = exactDecimal(pnl?.replace(/^-/, ""));
  if (!now) return { value, pnl };
  if (!pnl || !made || !then) return { value: exactText(now), pnl };
  const micros = (amount: Exact) => unitsAt(amount, 6, "half-up");
  const total = (pnl.startsWith("-") ? -micros(made) : micros(made)) + micros(now) - micros(then);
  return { value: exactText(now), pnl: (total < 0n ? "-" : "") + exactText({ n: total < 0n ? -total : total, scale: 6 }) };
}

/** Positions include transfers and full exits. Never infer a balance or a profit from the trade rows. */
export function holdingOf(page: WalletPageAnswer | undefined, coin: string | null, bought: string | null | undefined, live?: LiveCap | null) {
  const type = coin && normalizeStructTag(coin);
  const holding = page?.coins?.find(item => item.coin_type === type);
  const synced = page?.pnl.wallet_sync.status === "ready", asset = page?.pnl.assets.find(item => item.coin_type === type);
  // The page lists at most 250 coins, so one it leaves out may still be held. Only the index can say that it was all sold.
  const balance = holding?.balance ?? (synced && asset?.tracked_balance === "0" ? "0" : null);
  const pnl = synced && asset && asset.tracked_balance === balance ? asset.total_usd : null;
  if (balance === "0") return { value: "$0", ...profitOf(pnl, bought) };
  const now = live && balance ? atLivePrice(balance, holding?.value_usd ?? null, pnl, live) : { value: holding?.value_usd, pnl };
  return { value: now.value ? readableUsd(now.value) : null, ...profitOf(now.pnl, bought) };
}

/** What a side came to: "$0" when it has no trade, null while a part of it is not known. */
export const sideUsd = (totals: Totals | undefined, total: Totals[number] | undefined) => !totals ? null : !total ? "$0" : total.usd_value ? readableUsd(total.usd_value) : null;

/** The market cap a side was traded at on average, or its price where the coin's supply is not known. */
export function averageWorth(total: Totals[number] | undefined, supply: MarketCapSupply | null | undefined) {
  const known = averageUsd(total);
  return known && filledAt(known.usd, known.coins, supply);
}

/** `+$1,318 (+42.1%)`: the share is of what they paid, and left out while that is not known. */
export function profitOf(pnl: string | null | undefined, bought: string | null | undefined) {
  const move = exactDecimal(pnl?.replace(/^-/, ""));
  if (!pnl || !move) return { profit: null, tone: undefined };
  if (!move.n) return { profit: "$0", tone: undefined };
  const down = pnl.startsWith("-"), sign = down ? "−" : "+", cost = exactDecimal(bought);
  const share = cost?.n ? divideExact({ n: move.n * 100n, scale: move.scale }, cost, 1) : null;
  return { profit: sign + readableUsd(exactText(move)) + (share ? " (" + sign + exactText(share) + "%)" : ""), tone: down ? "down" : "up" };
}
