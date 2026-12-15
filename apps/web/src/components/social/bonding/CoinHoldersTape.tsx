"use client";

import { HOME_HOLDERS_MAX } from "@blast/core/web/contracts/coin-market.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useContext, useState } from "react";
import { resolveDefaultSuiName } from "#web/lib/sui-address-input.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { useQueries, type Query } from "@tanstack/react-query";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { holderKey, mergeHolderPages } from "./holder-pages.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { marketPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { HolderResults } from "#web/components/blast-ui/blocks/coin/HolderResults.tsx";
import { coinPanel } from "./coin-panel.tsx";

const BATCH = 50;
type Page = number | "top";

function nextPage(page: Awaited<ReturnType<typeof fetchCoinHolders>> | undefined, current: Page): Page | null {
  if (!page || current === "top") return null;
  // During a rolling deploy the previous API omits next_rank. It can still serve the top 100.
  if (current === 0 && page.next_rank === undefined && page.holders.length === BATCH) return "top";
  return page.next_rank && page.next_rank > current ? page.next_rank : null;
}

export const CoinHoldersTape = coinPanel(HolderResults, function useHolders(coinType) {
  const client = useAppQueryClient();
  const listening = useLiveListening();
  const [ranks, setRanks] = useState<Page[]>([0]);
  const top = ranks.at(-1) === "top";
  const [visible, observe] = useRowsInView(true);
  const pages = useQueries({ queries: ranks.map(rank => ({
    enabled: !top || rank === "top",
    queryKey: [...queryKeys.home.all, "coin-holders", coinType, BATCH, "avg_buy", "holder_wallet", rank],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const range = rank === "top" ? { limit: HOME_HOLDERS_MAX } : { limit: BATCH, afterRank: rank };
      const page = await fetchCoinHolders(coinType, signal, { ...range, why: true, averageBuy: true, holderWallet: true });
      if (page.coin_type !== coinType) throw new Error("Holders unavailable");
      return page;
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: (query: Query<Awaited<ReturnType<typeof fetchCoinHolders>>>) => {
      const rows = query.state.data?.holders;
      if (visible && rows?.length && !rows.some(row => visible.has(holderKey(row)))) return false;
      return marketPoll(listening)(query);
    },
  })) }, client);
  const last = pages.at(-1)!;
  // The wider snapshot supersedes the first page, including its wallet permissions.
  const active = top && last.data ? [last] : pages;
  const first = active[0]!;
  const next = nextPage(last.data, ranks.at(-1)!);
  const failed = active.find(page => page.isError);
  const holders = mergeHolderPages(active);
  const supply = useContext(ChartMarketCapSupply);
  // Resolve only the wallets in view, sharing the wallet switcher's cache.
  const wallets = holders.flatMap(row => {
    const address = row.actor.type === "address" ? row.actor.address : !failed && row.holder_wallet;
    return address && visible?.has(holderKey(row)) ? [address] : [];
  });
  const names = useQueries({ queries: wallets.map(address => ({
    queryKey: queryKeys.suiName(address),
    queryFn: () => resolveDefaultSuiName(address),
    staleTime: 300_000,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
    retry: false,
  })) }, client);
  const suiNames = new Map<string, string>();
  wallets.forEach((wallet, i) => {
    const name = names[i]?.data;
    if (name) suiNames.set(wallet, name);
  });
  return {
    data: first.data && { ...first.data, holders }, isPending: first.isPending, isError: !!failed, supply, suiNames, observe,
    retry: failed && (() => void failed.refetch()),
    rankLimit: top && last.data?.holders.length === HOME_HOLDERS_MAX ? HOME_HOLDERS_MAX : undefined,
    loadingMore: ranks.length > 1 && last.isPending,
    moreFailed: ranks.length > 1 && failed === last && !last.data,
    next: next === "top" ? BATCH : next, more: next !== null && !failed ? () => setRanks(previous => previous.includes(next) ? previous : [...previous, next]) : undefined,
  };
});
