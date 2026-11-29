"use client";

import { skipToken, useQueries, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

import { viewerSpreadDelay } from "../live-queries";

import { homeSaleRowQuery } from "./home-client";
import { stepsBack } from "./market-refresh";

/**
 * A sale still taking commits, as the list last read it: `open`, including one whose time is up but whose end is not
 * yet indexed. The list's own lifecycle decides, so the read stays mounted after the live row moves on.
 */
const takingCommits = (coin: HomeCoin): string | null =>
  coin.presale_id !== null && coin.sale !== null && coin.lifecycle === "open" ? coin.presale_id : null;

const later = (fresh: string, held: string): boolean => BigInt(fresh) > BigInt(held);

type SaleRead = Readonly<{ coins: readonly HomeCoin[] }> | undefined;
/** Stable, so TanStack keeps the combined array while no answer changes. */
const answers = (results: readonly Readonly<{ data: SaleRead }>[]): readonly SaleRead[] => results.map((result) => result.data);

/**
 * A personal list's sales with their live raise, backers and status. Following and Watchlist are private reads on a
 * 60 s poll; a sale's row is public, so each open sale on screen reads its own (`homeSaleRowQuery`), shared by every
 * viewer at the edge and read again on each activity hint by the hint bridge. Once that row has moved to a later
 * lifecycle (funded, cancelled, listed, or one Home does not know), its lifecycle and sale replace the list's, so the
 * status word flips with the number; every other figure stays the list's, for the list's own window. Within
 * one lifecycle only the raise and the backer count are taken, each only when it is higher than the list's. The read
 * itself keeps the furthest the sale has been seen (`keepSaleProgress`), so an older edge answer never rolls a
 * figure or the status back.
 */
export function useLiveSaleRows<Coin extends HomeCoin>(coins: readonly Coin[]): readonly Coin[] {
  const client = useAppQueryClient();
  const ids = useMemo(() => [...new Set(coins.map(takingCommits).filter((id) => id !== null))], [coins]);
  const rows = useQueries({
    queries: ids.map((id) => homeSaleRowQuery(id)),
    combine: answers,
  }, client);
  return useMemo(() => {
    const fresh = new Map(rows.flatMap((read) => read?.coins.flatMap((row) => (row.presale_id === null ? [] : [[row.presale_id, row] as const])) ?? []));
    if (fresh.size === 0) return coins;
    const live = coins.map((coin) => {
      const row = coin.presale_id === null ? undefined : fresh.get(coin.presale_id);
      if (!row || !coin.sale || stepsBack(row.lifecycle, coin.lifecycle)) return coin;
      // Only the sale's own facts: the public row is the 24 h read, and the list keeps its window's market figures.
      if (row.lifecycle !== coin.lifecycle) return { ...coin, lifecycle: row.lifecycle, sale: row.sale };
      if (!row.sale) return coin;
      const raised = later(row.sale.raised, coin.sale.raised);
      const backers = row.sale.participants > coin.sale.participants;
      if (!raised && !backers) return coin;
      return { ...coin, sale: {
        ...coin.sale,
        raised: raised ? row.sale.raised : coin.sale.raised,
        participants: backers ? row.sale.participants : coin.sale.participants,
      } };
    });
    // No row moved: the list's own array, so its rows keep their identity.
    return live.every((coin, index) => coin === coins[index]) ? coins : live;
  }, [coins, rows]);
}

type ListingRead = Pick<UseQueryResult, "isEnabled" | "isPlaceholderData" | "isPaused"> & {
  refetch: (options: { cancelRefetch: true }) => Promise<unknown>;
};

function newlyListedIds(coins: readonly HomeCoin[], live: readonly HomeCoin[], read: ListingRead): string[] {
  if (!read.isEnabled || read.isPlaceholderData || read.isPaused) return [];
  return live.flatMap((coin, index) =>
    coin.presale_id !== null && coin.lifecycle === "migrated" && coins[index]?.lifecycle !== "migrated" ? [coin.presale_id] : []);
}

/** Read the selected list once per newly listed sale in this tab. Its own answer supplies the market cap. */
export function useListedRefresh(coins: readonly HomeCoin[], live: readonly HomeCoin[], read: ListingRead): ReadonlySet<string> {
  const client = useAppQueryClient();
  const ids = newlyListedIds(coins, live, read);
  // Local markers share the tab's query client across Following, Watchlist and remounts. They never fetch.
  const markers = useQueries({
    queries: ids.map((id) => ({ queryKey: queryKeys.home.listedRefresh(id), queryFn: skipToken, gcTime: Infinity })),
  }, client);
  const unclaimed = ids.filter((_, index) => markers[index]?.data === undefined).sort().join(",");
  // A list request started before the sale listed can still return the old row.
  const readList = useEffectEvent(() => read.refetch({ cancelRefetch: true }));
  useEffect(() => {
    if (!unclaimed) return;
    const timer = setTimeout(() => {
      const keys = unclaimed.split(",").map(queryKeys.home.listedRefresh).filter((key) => client.getQueryData(key) === undefined);
      if (!keys.length) return;
      for (const key of keys) client.setQueryData(key, "reading");
      void readList().catch(() => undefined).finally(() => {
        for (const key of keys) client.setQueryData(key, "done");
      });
    }, viewerSpreadDelay());
    return () => clearTimeout(timer);
  }, [client, unclaimed]);
  return new Set(ids.filter((_, index) => markers[index]?.data !== "done"));
}
