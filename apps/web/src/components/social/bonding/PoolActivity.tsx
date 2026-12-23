"use client";

import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { HOME_HOLDERS_MAX } from "@blast/core/web/contracts/coin-market.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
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
import { PublicError } from "#web/lib/errors.ts";
import { hasFailed } from "#web/lib/query/failed-read.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CoinHoldersTape } from "./CoinHoldersTape.tsx";
import { useListVisit } from "#web/components/blast-ui/list-restoration.ts";
import type { ActivityTab, CoinTradingActivity } from "./CoinPageParts.tsx";
import { CoinVesting } from "./PoolVestingPanel.tsx";
import { ListedThesisPost } from "./ListedThesisPost.tsx";
import { ListedTheses, ThesesUnavailable, useListedTheses, usePrivateReads, type OlderPlace } from "./ListedTheses.tsx";
import { HOLDS_NOW, holderFigures, unserved, withPosted, withPrivate } from "./thesis-stamp.ts";
import { PositionStamp } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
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
    holders: <CoinHoldersTape coinType={coinType} source={{ symbol }} />,
    holderSummary: (open, holders) => <CoinVesting coinType={coinType} source={{ open, children: holders }} />,
    vestings: <CoinVesting coinType={coinType} source={{ symbol }} />,
    top: typeof source === "string" ? <RankedTraders coinKey={source} /> : <IndexedPoolTraders {...source} />,
    posts: typeof source === "string" ? <HolderTheses coinType={coinType} /> : <IndexedTheses key={coinType} coinType={coinType} symbol={symbol} />,
  };
}

/** How long the older theses, already here, wait for the theses read before they show without it. */
const THESES_WAIT_MS = 2_000;

function IndexedTheses({ coinType, symbol }: Readonly<{ coinType: string; symbol: string }>) {
  const read = useHolderTheses(coinType);
  return <TradingCoinTheses coinType={coinType} symbol={symbol} reading={!!read.data && holderPosts(read.data.holders).length > 0}
    older={(under) => <HolderThesesView coinType={coinType} read={read} after={under?.after} empty={under && "No theses yet"} />} />;
}

/** Whether a read has been waited for longer than the older theses do. */
function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), THESES_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return slow;
}

/**
 * Whether the tab is the older theses alone: the theses read fails (a 404 included) or is slow. It stays that way for
 * the visit: a late answer never pushes down what someone is reading. The next visit has it.
 */
function useOlderAlone(read: ReturnType<typeof useListedTheses>, reading: boolean): boolean {
  const [olderOnly, setOlderOnly] = useState(false);
  const [refused, setRefused] = useState(false);
  const waiting = !read.data;
  const slow = useSlow(waiting);
  // With no older thesis to read there is nothing to push down, so a late answer still takes the panel.
  const yields = waiting && (hasFailed(read) || read.failureCount > 0 || (slow && reading));
  if (yields && reading && !olderOnly) setOlderOnly(true);
  // The server takes no theses on this coin: its older ones are all there is, one or none.
  const refusal = read.error instanceof PublicError && read.error.httpStatus === 404;
  if (refusal && !refused) setRefused(true);
  return olderOnly || refusal || (yields && (reading || refused));
}

/**
 * A trading coin's theses: the box, each author's thesis with its stamp, then the older theses, written on trades,
 * or those alone. With no older thesis to read, a failure says so beside Retry.
 */
export function TradingCoinTheses({ coinType, symbol, reading, older }: Readonly<{
  coinType: string;
  symbol: string;
  /** There are older theses to read. */
  reading: boolean;
  /** The older theses as the whole tab, or under the box; `after` theses, only their own rows show. */
  older: (under?: OlderPlace) => ReactNode;
}>) {
  const [posted, setPosted] = useState<readonly CoinThesis[]>([]);
  const read = useListedTheses(coinType);
  const known = usePrivateReads(coinType);
  if (useOlderAlone(read, reading)) return older();
  if (!read.data) return hasFailed(read) ? <ThesesUnavailable read={read} /> : <PendingPanel label="Loading theses" />;
  const served = read.data.pages.flatMap((page) => page.theses);
  // Let go for good: a page that drops the thesis later must not bring back the stamp it was posted with.
  const pending = unserved(posted, served);
  if (pending.length < posted.length) setPosted(pending);
  // Any read that has a post is newer than the answer to posting it.
  const own = withPrivate(pending, null, known);
  const rows = withPosted(served, own);
  return <>
    <ListedThesisPost coinType={coinType} symbol={symbol} onPosted={(thesis) => setPosted((current) => [thesis, ...current])} />
    {rows.length > 0 ? <ListedTheses coinType={coinType} symbol={symbol} rows={rows} posted={own} read={read} /> : null}
    {rows.length > 0 ? <div className={styles.after}>{older({ after: true })}</div> : older({ after: false })}
  </>;
}

function useHolderTheses(coinType: string) {
  return useQuery({
    queryKey: [...queryKeys.home.all, "holder-theses", coinType],
    queryFn: ({ signal }) => fetchCoinHolders(coinType, signal, { why: true, limit: HOME_HOLDERS_MAX }),
    staleTime: 30_000,
  }, useAppQueryClient());
}

/** The holders who wrote a thesis on a trade. */
const holderPosts = (holders: readonly HomeHolderPosition[]) => holders.filter(holder => holder.why && holder.why_entry_id);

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
  if (read.data?.coin_type !== coinType) {
    if (after) return null;
    return read.data || hasFailed(read) ? <ThesesUnavailable read={read} /> : <PendingPanel label="Loading theses" />;
  }
  const posts = holderPosts(read.data.holders)
    .sort((a, b) => (b.why_at_ms ?? 0) - (a.why_at_ms ?? 0));
  if (!posts.length) return after ? null : <EmptyState title={empty ?? (read.data.next_rank ? "No theses from top holders" : "No holder theses yet")} />;
  const list = { holders: read.data.holders, posts, nowMs: read.data.as_of.timestamp_ms + read.data.as_of.lag_ms };
  return <HolderThesisList {...list} stamped={after} />;
}

/**
 * Each holder's thesis as a feed row: who and when, the words, then the holding that backs them. Under the stamped
 * theses (`stamped`) the holding takes their columns, its rank and profit behind the tap.
 */
function HolderThesisList({ holders, posts, nowMs, stamped = false }: Readonly<{ holders: readonly HomeHolderPosition[]; posts: readonly HomeHolderPosition[]; nowMs: number; stamped?: boolean }>) {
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
        position={stamped ? null : { title: rank > 0 ? `Holder #${rank}` : "Holder", sub: row.share ? `${row.share} of supply` : undefined, stats }}
        stamp={stamped ? <PositionStamp label="Position now" figures={holderFigures(holder)} live={HOLDS_NOW} facts={[
          { label: "Holder", value: `#${rank}` },
          ...(row.profit ? [{ label: "Profit", value: row.profit.text }] : []),
        ]} /> : undefined}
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
