"use client";

import { useQueries } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

import { VIEWER_SPREAD_MS } from "../live-queries";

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

/**
 * A sale that lists while its list still says open shows "Listed" with no market figures: the public read is a 24 h
 * row, and the list's figures are for the viewer's window. So the list reads once more for it, and until that read
 * settles the row's market cap shows the loading state; then the list's answer stands, a dash if it still has no
 * price. A listing reaches every tab at once and the personal reads are not edge-shared, so each tab waits a random
 * part of `VIEWER_SPREAD_MS`, as the hint bridge does for the viewer's reads. Each sale asks once per mount (`asked`),
 * whatever re-renders, hints or polls follow; the read is the list's own query, with its bounded retries, and nothing
 * here retries. Returns the sales whose market cap is loading.
 */
export function useListedRefresh(coins: readonly HomeCoin[], live: readonly HomeCoin[], refresh: () => Promise<unknown>): ReadonlySet<string> {
  const asked = useRef(new Set<string>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());
  const listed = live.flatMap((coin, index) =>
    coin.presale_id !== null && coin.lifecycle === "migrated" && coins[index]?.lifecycle !== "migrated" ? [coin.presale_id] : []).join(",");
  const ask = useEffectEvent((ids: readonly string[]) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      void refresh().catch(() => undefined).finally(() => setSettled((done) => new Set([...done, ...ids])));
    }, Math.floor(Math.random() * VIEWER_SPREAD_MS));
    timers.current.add(timer);
  });
  useEffect(() => {
    const fresh = listed.split(",").filter((id) => id !== "" && !asked.current.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) asked.current.add(id);
    ask(fresh);
  }, [listed]);
  useEffect(() => {
    const pending = timers.current;
    return () => { for (const timer of pending) clearTimeout(timer); };
  }, []);
  return useMemo(() => new Set(listed.split(",").filter((id) => id !== "" && !settled.has(id))), [listed, settled]);
}
