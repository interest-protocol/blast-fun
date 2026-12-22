"use client";

import { useEffect, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { fillRow, type Fill, type SaleResult, type TradeRow } from "#web/components/blast-ui/blocks/profile/trade-rows.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { walletSales } from "./profile-sales.ts";
import { mergedStreams, streamEdge, type StreamCursor, type StreamPage, type StreamRead } from "./wallet-streams.ts";
import { fetchWalletTrades } from "./wallet-trades.ts";

type WalletFill = Readonly<{ fill: Fill; wallet: string }>;

const tradedAt = ({ fill }: WalletFill) => Number(fill.timestamp_ms);
const soldAt = (sale: SmartMoneyFill) => sale.timestampMs;

async function trades(address: string, before: string | null, signal: AbortSignal): Promise<StreamPage<WalletFill>> {
  const page = await fetchWalletTrades(address, before, signal);
  return { rows: page.trades.map(fill => ({ fill, wallet: address })), next: page.next };
}

async function sales(address: string, before: string | null, signal: AbortSignal): Promise<StreamPage<SmartMoneyFill>> {
  const page = await walletSales(address, before, signal);
  return { rows: page.trades, next: page.next };
}

type Source<T> = Readonly<{
  path: "trades" | "sales";
  read: (address: string, before: string | null, signal: AbortSignal) => Promise<StreamPage<T>>;
  at: (row: T) => number;
}>;
const TRADES: Source<WalletFill> = { path: "trades", read: trades, at: tradedAt };
const SALES: Source<SmartMoneyFill> = { path: "sales", read: sales, at: soldAt };

/** Several wallets read as one list: the first page of each together, then one wallet at a time. */
function useStreams<T>({ path, read, at }: Source<T>, addresses: readonly string[], enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.wallets.read([...addresses].sort().join(","), path), "merged"],
    enabled: enabled && addresses.length > 0,
    initialPageParam: null as StreamCursor,
    queryFn: async ({ pageParam, signal }): Promise<readonly StreamRead<T>[]> => pageParam
      ? [{ address: pageParam.address, ...await read(pageParam.address, pageParam.before, signal) }]
      : Promise.all(addresses.map(async address => ({ address, ...await read(address, null, signal) }))),
    getNextPageParam: (_last, pages) => streamEdge(pages, at).cursor,
    retry: false,
    staleTime: 30_000,
    // A new trade shows within a minute. A reader far down a long list keeps their place instead.
    refetchInterval: query => query.state.status === "success" && query.state.data?.pages.length === 1 ? 60_000 : false,
  }, useAppQueryClient());
}

/** What each sale of these wallets made, by trade id, read back as far as the oldest trade shown. */
export function useSaleResults(addresses: readonly string[], enabled: boolean, oldest: number): ReadonlyMap<string, SaleResult> {
  const made = useStreams(SALES, addresses, enabled);
  const behind = made.hasNextPage && !made.isFetching && !made.isError && streamEdge(made.data?.pages ?? [], soldAt).edge > oldest;
  const { fetchNextPage } = made;
  useEffect(() => { if (behind) void fetchNextPage(); }, [behind, fetchNextPage]);
  return useMemo(() => new Map(made.data?.pages.flat().flatMap(page => page.rows).map(sale => [sale.position, sale])), [made.data]);
}

/**
 * The trades of one wallet, or of several as one list, with what each sale made. The result comes
 * from its own read, so a trade shows as soon as it is known and never waits for its PnL.
 */
export function useTradeFeed(addresses: readonly string[], enabled: boolean, icons?: ReadonlyMap<string, string | null>) {
  const feed = useStreams(TRADES, addresses, enabled);
  const rows = useMemo<TradeRow[]>(() => mergedStreams(feed.data?.pages ?? [], tradedAt)
    .map(({ fill, wallet }) => fillRow(fill, wallet, icons?.get(fill.coin_type))), [feed.data, icons]);
  return { feed, rows, results: useSaleResults(addresses, enabled, rows.at(-1)?.at ?? Infinity) };
}
