"use client";

import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

import { homeSaleRowQuery } from "./home-client";

/**
 * A sale still taking commits, as the list last read it: `open`, including one whose time is up but whose end is not
 * yet indexed. The list's own lifecycle decides, so the read stays mounted after the live row moves on.
 */
const takingCommits = (coin: HomeCoin): string | null =>
  coin.presale_id !== null && coin.sale !== null && coin.lifecycle === "open" ? coin.presale_id : null;

/** How far a sale has moved; a row never steps back. A lifecycle Home does not know ranks below all of them. */
const STAGE: Readonly<Record<string, number>> = { pending: 0, open: 1, funded: 2, cancelled: 2, migrated: 3 };
const stage = (lifecycle: string): number => STAGE[lifecycle] ?? -1;
const later = (fresh: string, held: string): boolean => BigInt(fresh) > BigInt(held);

type SaleRow = HomeCoin | null | undefined;
/** Stable, so TanStack keeps the combined array while no answer changes. */
const answers = (results: readonly Readonly<{ data: SaleRow }>[]): readonly SaleRow[] => results.map((result) => result.data);

/**
 * A personal list's sales with their live raise, backers and status. Following and Watchlist are private reads on a
 * 60 s poll; a sale's row is public, so each open sale on screen reads its own (`homeSaleRowQuery`), shared by every
 * viewer at the edge and read again on each activity hint by the hint bridge. Once that row has moved to a later
 * lifecycle (funded, cancelled, listed), it replaces the list's row, so the status word flips with the number. Within
 * one lifecycle only the raise and the backer count are taken, each only when it is higher: an older edge answer
 * never rolls either back.
 */
export function useLiveSaleRows<Coin extends HomeCoin>(coins: readonly Coin[]): readonly Coin[] {
  const client = useAppQueryClient();
  const ids = useMemo(() => [...new Set(coins.map(takingCommits).filter((id) => id !== null))], [coins]);
  const rows = useQueries({
    queries: ids.map((id) => homeSaleRowQuery(id)),
    combine: answers,
  }, client);
  return useMemo(() => {
    const fresh = new Map(ids.flatMap((id, index) => (rows[index] ? [[id, rows[index]] as const] : [])));
    if (fresh.size === 0) return coins;
    return coins.map((coin) => {
      const row = coin.presale_id === null ? undefined : fresh.get(coin.presale_id);
      if (!row || !coin.sale) return coin;
      if (stage(row.lifecycle) > stage(coin.lifecycle)) return { ...coin, ...row };
      if (stage(row.lifecycle) < stage(coin.lifecycle) || !row.sale) return coin;
      const raised = later(row.sale.raised, coin.sale.raised);
      const backers = row.sale.participants > coin.sale.participants;
      if (!raised && !backers) return coin;
      return { ...coin, sale: {
        ...coin.sale,
        raised: raised ? row.sale.raised : coin.sale.raised,
        participants: backers ? row.sale.participants : coin.sale.participants,
      } };
    });
  }, [coins, ids, rows]);
}
