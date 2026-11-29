"use client";

import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

import { homeSaleRowQuery } from "./home-client";

/** A sale whose raise can still move: open, or past its end while late commits are indexed (`closed`). */
const takingCommits = (coin: HomeCoin): string | null =>
  coin.presale_id !== null && coin.sale !== null && (coin.lifecycle === "open" || coin.lifecycle === "closed") ? coin.presale_id : null;

type SaleRow = HomeCoin["sale"] | undefined;
/** Stable, so TanStack keeps the combined array while no answer changes. */
const answers = (results: readonly Readonly<{ data: SaleRow }>[]): readonly SaleRow[] => results.map((result) => result.data);

/**
 * A personal list's sales with their live raise and backers. Following and Watchlist are private reads on a 60 s
 * poll; a sale's raise is public, so each sale on screen reads its own row (`homeSaleRowQuery`), shared by every
 * viewer at the edge and read again on each activity hint by the hint bridge. Every other figure keeps the list's read.
 * A row only moves forward: an older edge answer never rolls a raise back.
 */
export function useLiveSaleRows<Coin extends HomeCoin>(coins: readonly Coin[]): readonly Coin[] {
  const client = useAppQueryClient();
  const ids = useMemo(() => [...new Set(coins.map(takingCommits).filter((id) => id !== null))], [coins]);
  const sales = useQueries({
    queries: ids.map((id) => homeSaleRowQuery(id)),
    combine: answers,
  }, client);
  return useMemo(() => {
    const fresh = new Map(ids.flatMap((id, index) => (sales[index] ? [[id, sales[index]] as const] : [])));
    if (fresh.size === 0) return coins;
    return coins.map((coin) => {
      const sale = coin.presale_id === null ? undefined : fresh.get(coin.presale_id);
      if (!sale || !coin.sale || BigInt(sale.raised) <= BigInt(coin.sale.raised)) return coin;
      return { ...coin, sale: { ...coin.sale, raised: sale.raised, participants: sale.participants } };
    });
  }, [coins, ids, sales]);
}
