"use client";

import type { ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { HOME_HOLDERS_MAX } from "@blast/core/web/contracts/coin-market.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { fetchHomeThread } from "../coin-home/home-client.ts";
import { rankPoolTraders } from "#web/components/blast-ui/blocks/coin/pool-traders.ts";
import { PoolTraders } from "#web/components/blast-ui/blocks/coin/PoolTraders.tsx";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CoinHoldersTape } from "./CoinHoldersTape.tsx";
import { useListVisit } from "#web/components/blast-ui/list-restoration.ts";
import type { ActivityTab, CoinTradingActivity } from "./CoinPageParts.tsx";
import { CoinVesting } from "./PoolVestingPanel.tsx";

export function usePoolActivity(coinType: string, symbol: string, presaleId?: string): Omit<ComponentProps<typeof CoinTradingActivity>, "trades"> {
  return {
    coin: true, lazy: !!presaleId, defaultTab: presaleId ? "holders" : "trades",
    visit: useListVisit<ActivityTab>(), visitKey: "coin-activity:" + (presaleId ?? coinType),
    recentTraders: true, holders: <CoinHoldersTape coinType={coinType} source={{ symbol }} />,
    holderSummary: (open, holders) => <CoinVesting coinType={coinType} source={{ open, children: holders }} />,
    vestings: <CoinVesting coinType={coinType} />,
    top: <RankedTraders coinKey={presaleId ?? coinType} />,
    posts: <HolderTheses coinType={coinType} />,
  };
}

function HolderTheses({ coinType }: Readonly<{ coinType: string }>) {
  const read = useQuery({
    queryKey: [...queryKeys.home.all, "holder-theses", coinType],
    queryFn: ({ signal }) => fetchCoinHolders(coinType, signal, { why: true, limit: HOME_HOLDERS_MAX }),
    staleTime: 30_000,
  }, useAppQueryClient());
  if (read.isPending) return <PendingPanel label="Loading theses" />;
  if (!read.data || read.data.coin_type !== coinType) return <EmptyState title="Theses unavailable"
    action={<KitButton onClick={() => void read.refetch()}>Retry</KitButton>} />;
  const posts = read.data.holders.filter(holder => holder.why && holder.why_entry_id)
    .sort((a, b) => (b.why_at_ms ?? 0) - (a.why_at_ms ?? 0));
  if (!posts.length) return <EmptyState title={read.data.next_rank ? "No theses from top holders" : "No holder theses yet"} />;
  return <>{posts.map(({ why_entry_id, actor, why }) => <article key={why_entry_id}>
    <strong>{actor.type === "account" ? actor.callsign : actor.short}</strong>
    <p>{why}</p>
  </article>)}</>;
}

function RankedTraders({ coinKey }: Readonly<{ coinKey: string }>) {
  const read = useQuery({
    queryKey: [...queryKeys.home.all, "pool-traders", coinKey],
    queryFn: ({ signal }) => fetchHomeThread(coinKey, "24h", null, signal, { exactTradeUsd: true }),
    staleTime: 30_000,
  }, useAppQueryClient());
  return <PoolTraders rows={read.data && rankPoolTraders(read.data.participants)}
    partial={!!read.data?.next_cursor} pending={read.isPending} retry={() => void read.refetch()} />;
}
