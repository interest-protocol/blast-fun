"use client";

import { useEffect, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { recentPayments, readFunderBalance, type PaymentRequest } from "./wallet-activity.ts";
import { trailBalances, walletTrail, type Layers, type sharedWallet } from "./wallet-layers.ts";

function usePages(requests: PaymentRequest[], start: number) {
  return useQueries({ queries: requests.map(request => ({
    queryKey: ["blast", "public", "recent-payments", "mainnet", start, request],
    queryFn: ({ signal }: { signal: AbortSignal }) => recentPayments(request, start, signal),
    staleTime: request.cursor || request.upstream ? Infinity : 60_000, retry: 1, refetchOnWindowFocus: false,
  })) }, useAppQueryClient());
}

type Continuation = { id: string; cursor: string };

export function appendPages(pages: Record<string, string[]>, next: Continuation[]) {
  const updated = { ...pages };
  for (const { id, cursor } of next) {
    const seen = updated[id] ?? [];
    if (!seen.includes(cursor)) updated[id] = [...seen, cursor];
  }
  return updated;
}

function useReceipts(start: number, requests: PaymentRequest[]) {
  const [pages, setPages] = useState<Record<string, string[]>>({});
  const first = usePages(requests, start);
  // An older page belongs to its exact wallet, direction, time window and head cursor.
  const trails = first.map((read, i) => {
    const request = requests[i]!;
    const head = read.data?.next;
    const id = JSON.stringify([start, request, head]);
    return { request, id, head, cursors: pages[id] ?? [] };
  });
  const follow = trails.flatMap(({ request, cursors }) => cursors.map(cursor => ({ ...request, cursor })));
  const older = usePages(follow, start);
  const reads = [...first, ...older];
  const next: Continuation[] = [];
  let stalled = false;
  let offset = 0;
  for (const { id, head, cursors } of trails) {
    offset += cursors.length;
    const cursor = cursors.length ? older[offset - 1]?.data?.next : head;
    if (cursor && cursors.includes(cursor)) stalled = true;
    else if (cursor) next.push({ id, cursor });
  }
  // Advance each stream independently. The existing shared reader paces these
  // requests, pauses hidden tabs and cancels work when a layer closes.
  const continuation = next.length ? JSON.stringify(next) : null;
  useEffect(() => {
    if (!continuation) return;
    const pending: Continuation[] = JSON.parse(continuation);
    const timer = setTimeout(() => setPages(current => appendPages(current, pending)), 0);
    return () => clearTimeout(timer);
  }, [continuation]);
  return { rows: reads.flatMap(read => read.data?.rows ?? []), reads, more: Boolean(continuation), stalled };
}

function useBalances(links: CoinLinks, owners: string[]) {
  const interval = Math.max(60_000, owners.length * 1_000);
  const reads = useQueries({ queries: owners.map(owner => ({
    queryKey: ["blast", "public", "funder-balance", "mainnet", links.coin, owner],
    queryFn: ({ signal }: { signal: AbortSignal }) => readFunderBalance(owner, links.coin, signal),
    staleTime: 30_000, retry: 1, refetchInterval: (query: Parameters<typeof pollInterval>[1]) => pollInterval(interval, query),
  })) }, useAppQueryClient());
  const amounts = new Map(owners.flatMap((owner, index) => {
    const read = reads[index];
    return read?.data === undefined || read.isError ? [] : [[owner, BigInt(read.data)] as const];
  }));
  return { reads, amounts };
}

export function useWalletTrail(links: CoinLinks, roots: readonly string[], layers: Layers, mainnet: boolean, shared?: ReturnType<typeof sharedWallet>) {
  const known = new Set(links.holders.map(holder => holder.address));
  const base = walletTrail(links, roots, layers, [], shared);
  const indexed = new Set(links.holders.filter(holder => holder.funder).map(holder => holder.address));
  // Off, it asks for nothing, so what an earlier view read cannot show either: on a past day that is from later.
  const requests = !mainnet ? [] : base.members.filter(address => base.tiers.get(address) === 0).flatMap(address => [
    ...(!indexed.has(address) && layers.funding !== "0" ? [{ address, upstream: true }] : []),
    ...(layers.sent !== "0" ? [{ address, upstream: false }] : []),
  ]);
  // A map refresh must not invalidate cursors while someone is tracing older payments.
  const [start] = useState(() => Math.max(0, Math.floor(links.checkpoint / 1000) * 1000 - 4_000_000));
  const history = useReceipts(start, requests);
  const trail = history.rows.length ? walletTrail(links, roots, layers, history.rows, shared) : base;
  const balances = useBalances(links, mainnet ? trail.members.filter(address => !known.has(address)) : []);
  const payments = history.reads;
  const errors = [...payments, ...balances.reads].filter(read => read.isError);
  const failed = history.stalled || payments.some(read => read.isError);
  const loading = history.more || payments.some(read => read.isPending || (read.isError && read.isFetching));
  const checking = balances.reads.some(read => read.isPending || (read.isError && read.isFetching));
  const totals = trailBalances(links, trail.members, balances.amounts);
  return { ...trail, ...totals, partial: failed || loading || Boolean(totals.missing), loading, checking, failed,
    retry: errors.length ? () => errors.forEach(read => void read.refetch()) : null };
}
