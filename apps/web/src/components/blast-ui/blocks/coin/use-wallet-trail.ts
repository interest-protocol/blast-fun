"use client";

import { useQueries } from "@tanstack/react-query";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { recentPayments, readFunderBalance } from "./wallet-activity.ts";
import { secondHop, trailBalances, walletTrail, type Layers } from "./wallet-layers.ts";

// A large group cannot fan out into hundreds of RPCs. Tracing a wallet gives it priority.
const HISTORY_LIMIT = 4;
const BALANCE_LIMIT = 8;

function useReceipts(links: CoinLinks, requests: { address: string; upstream: boolean; before?: number }[], enabled: boolean) {
  const reads = useQueries({ queries: requests.slice(0, HISTORY_LIMIT).map(({ address, upstream, before }) => ({
    enabled,
    queryKey: ["blast", "public", "recent-payments", "mainnet", address, upstream, before],
    queryFn: ({ signal }: { signal: AbortSignal }) => recentPayments(address, upstream, links.checkpoint, signal, before),
    staleTime: 60_000, retry: false, refetchOnWindowFocus: false,
  })) }, useAppQueryClient());
  return { rows: reads.flatMap(read => read.data ?? []), loading: reads.some(read => read.isFetching),
    failed: reads.some(read => read.isError), capped: requests.length > HISTORY_LIMIT };
}

export function useWalletTrail(links: CoinLinks, roots: readonly string[], layers: Layers, mainnet: boolean, selected?: string) {
  const known = new Map(links.holders.map(holder => [holder.address, holder]));
  const base = walletTrail(links, roots, layers);
  const requests = roots.flatMap(address => [
    ...(!known.has(address) && layers.funding !== "0" ? [{ address, upstream: true }] : []),
    ...(layers.sent !== "0" ? [{ address, upstream: false }] : []),
  ]);
  const first = useReceipts(links, requests, mainnet);
  const one = first.rows.length ? walletTrail(links, roots, layers, first.rows) : base;
  const next = secondHop(one, layers, new Set(known.keys()));
  const second = useReceipts(links, next, mainnet);
  const trail = second.rows.length ? walletTrail(links, roots, layers, [...first.rows, ...second.rows]) : one;
  const missing = trail.members.filter(address => !known.has(address));
  const owners = missing;
  const reads = useQueries({ queries: owners.map((owner, index) => ({
    enabled: mainnet && (index < BALANCE_LIMIT || selected === owner),
    queryKey: ["blast", "public", "funder-balance", "mainnet", links.coin, owner],
    queryFn: ({ signal }: { signal: AbortSignal }) => readFunderBalance(owner, links.coin, signal),
    staleTime: 30_000, retry: false, refetchInterval: (query: Parameters<typeof pollInterval>[1]) => pollInterval(60_000, query),
  })) }, useAppQueryClient());
  const amounts = new Map(owners.flatMap((owner, index) => {
    const read = reads[index];
    return read?.data === undefined || read.isError ? [] : [[owner, BigInt(read.data)] as const];
  }));
  return { ...trail, ...trailBalances(links, trail.members, amounts),
    loading: first.loading || second.loading, failed: first.failed || second.failed, capped: first.capped || second.capped };
}
