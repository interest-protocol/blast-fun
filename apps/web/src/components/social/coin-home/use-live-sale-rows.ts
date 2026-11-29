"use client";

import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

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
    return coins.map((coin) => {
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
  }, [coins, rows]);
}
