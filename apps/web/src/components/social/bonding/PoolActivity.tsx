"use client";

import { useState, type ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { HOME_HOLDERS_MAX } from "@blast/core/web/contracts/coin-market.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { fetchHomeThread } from "../coin-home/home-client.ts";
import { exactAtoms } from "@blast/core/web/exact-amount.ts";
import { executionUsd } from "#web/components/launchpad/chart/last-trade-usd.ts";
import type { ActivityUnits } from "#web/components/launchpad/activity/ActivityView.tsx";
import type { useIndexedPoolTradeView } from "../coins/IndexedPoolTrades.tsx";
import { POOL_TRADES_LOOKBACK } from "../coins/indexed-pool-live.ts";
import { rankPoolSwaps, rankPoolTraders } from "#web/components/blast-ui/blocks/coin/pool-traders.ts";
import { PoolTraders } from "#web/components/blast-ui/blocks/coin/PoolTraders.tsx";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CoinHoldersTape } from "./CoinHoldersTape.tsx";
import { useListVisit } from "#web/components/blast-ui/list-restoration.ts";
import type { ActivityTab, CoinTradingActivity } from "./CoinPageParts.tsx";
import { CoinVesting } from "./PoolVestingPanel.tsx";
import { ListedThesisPost } from "./ListedThesisPost.tsx";
import { ListedTheses, listedRows, useListedTheses } from "./ListedTheses.tsx";
import styles from "./ListedTheses.module.css";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { ThesisList, ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { holderRows } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { bxAgo } from "@blast/core/lib/format.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import type { CoinThesis } from "@blast/core/web/contracts/coin-theses.ts";

type IndexedActivityProps = Readonly<{
  trades: ReturnType<typeof useIndexedPoolTradeView>;
  units: ActivityUnits;
}>;

function IndexedPoolTraders({ trades, units }: IndexedActivityProps) {
  const { recent, unavailable, pending, retry } = trades;
  const swaps = trades.rankable.slice(0, POOL_TRADES_LOOKBACK);
  if (unavailable) return <PoolTraders retry={() => void retry()} />;
  if (pending) return <PoolTraders pending />;
  const ranked = rankPoolSwaps(swaps.map(row => {
    const quote = recent.quotes?.get(row.position) ?? units;
    const usd = executionUsd(row.volumeUsd, quote.quoteType, exactAtoms(row.amounts.quote, quote.quoteDecimals));
    return { actor: row.actor, kind: row.kind, usd };
  }));
  return <PoolTraders rows={ranked} swapCount={swaps.length} />;
}

export function usePoolActivity(coinType: string, symbol: string, source: string | IndexedActivityProps): Omit<ComponentProps<typeof CoinTradingActivity>, "trades"> {
  const presaleId = typeof source === "string" ? source : undefined;
  return {
    coin: true, lazy: !!presaleId, defaultTab: presaleId ? "holders" : "trades",
    visit: useListVisit<ActivityTab>(), visitKey: "coin-activity:" + (presaleId ?? coinType),
    recentTraders: true, holders: <CoinHoldersTape coinType={coinType} source={{ symbol }} />,
    holderSummary: (open, holders) => <CoinVesting coinType={coinType} source={{ open, children: holders }} />,
    vestings: <CoinVesting coinType={coinType} source={{ symbol }} />,
    top: typeof source === "string" ? <RankedTraders coinKey={source} /> : <IndexedPoolTraders {...source} />,
    posts: typeof source === "string" ? <HolderTheses coinType={coinType} /> : <IndexedTheses coinType={coinType} symbol={symbol} />,
  };
}

/**
 * A listed coin's theses: the box, each author's thesis with its stamp, then the theses holders wrote on their trades.
 * Until the theses read answers, and whenever it doesn't (a 404 included), the tab is the holder theses alone.
 */
function IndexedTheses({ coinType, symbol }: Readonly<{ coinType: string; symbol: string }>) {
  const client = useAppQueryClient();
  const [posted, setPosted] = useState<readonly CoinThesis[]>([]);
  const read = useListedTheses(coinType);
  const holders = useHolderTheses(coinType);
  // Hold the panel for the first answer only: a failing read must not keep the holder theses waiting.
  if (read.isPending && read.failureCount === 0) return <PendingPanel label="Loading theses" />;
  if (!read.data) return <HolderThesesView coinType={coinType} read={holders} />;
  const rows = listedRows(read, posted);
  return <>
    <ListedThesisPost coinType={coinType} symbol={symbol} onPosted={(thesis) => {
      setPosted((current) => [thesis, ...current]);
      void client.invalidateQueries({ queryKey: queryKeys.home.coinTheses(coinType) }, { cancelRefetch: false });
    }} />
    {rows.length > 0 ? <ListedTheses coinType={coinType} symbol={symbol} rows={rows} posted={posted} read={read} /> : null}
    <HolderThesesView coinType={coinType} read={holders} after={rows.length > 0} empty="No theses yet" />
  </>;
}

function useHolderTheses(coinType: string) {
  return useQuery({
    queryKey: [...queryKeys.home.all, "holder-theses", coinType],
    queryFn: ({ signal }) => fetchCoinHolders(coinType, signal, { why: true, limit: HOME_HOLDERS_MAX }),
    staleTime: 30_000,
  }, useAppQueryClient());
}

function HolderTheses({ coinType }: Readonly<{ coinType: string }>) {
  return <HolderThesesView coinType={coinType} read={useHolderTheses(coinType)} />;
}

function HolderThesesView({ coinType, read, after = false, empty }: Readonly<{
  coinType: string;
  read: ReturnType<typeof useHolderTheses>;
  /** Under a list that already has rows: only its own rows show, never a second loading, empty or failed panel. */
  after?: boolean;
  empty?: string;
}>) {
  if (read.isPending) return after ? null : <PendingPanel label="Loading theses" />;
  if (!read.data || read.data.coin_type !== coinType) return after ? null : <EmptyState title="Theses unavailable"
    action={<KitButton onClick={() => void read.refetch()}>Retry</KitButton>} />;
  const posts = read.data.holders.filter(holder => holder.why && holder.why_entry_id)
    .sort((a, b) => (b.why_at_ms ?? 0) - (a.why_at_ms ?? 0));
  if (!posts.length) return after ? null : <EmptyState title={empty ?? (read.data.next_rank ? "No theses from top holders" : "No holder theses yet")} />;
  const list = <HolderThesisList holders={read.data.holders} posts={posts} nowMs={read.data.as_of.timestamp_ms + read.data.as_of.lag_ms} />;
  return after ? <div className={styles.after}>{list}</div> : list;
}

/** Each holder's thesis as a feed row: who and when, the words, then the holding that backs them. */
function HolderThesisList({ holders, posts, nowMs }: Readonly<{ holders: readonly HomeHolderPosition[]; posts: readonly HomeHolderPosition[]; nowMs: number }>) {
  const rows = holderRows(posts, null);
  return <ThesisList label="Holder theses">{posts.map((holder, index) => {
    const row = rows[index]!;
    const rank = holders.indexOf(holder) + 1;
    const stats = [{ label: "Position", value: row.value }, { label: "Profit", value: row.profit?.text ?? null, tone: row.profit?.direction }];
    const at = holder.why_at_ms;
    return <li key={holder.why_entry_id}>
      <ThesisPost
        avatar={<AvatarBall decorative name={row.name} src={row.avatar} toneKey={row.key} />}
        author={<span className={holder.actor.type === "account" ? undefined : "mono"}>{row.name}</span>}
        time={at == null ? null : <DateStamp at={new Date(at).toISOString()} displayText={bxAgo(at, nowMs)} label="thesis time" />}
        body={holder.why ?? ""}
        position={{ title: rank > 0 ? `Holder #${rank}` : "Holder", sub: row.share ? `${row.share} of supply` : undefined, stats }}
        rockets={holder.why_rockets ?? null}
      />
    </li>;
  })}</ThesisList>;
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
