"use client";

import type { ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { hasFailed } from "#web/lib/query/failed-read.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { askNameAgain, useSure } from "#web/components/launchpad/activity/name-age.ts";
import { useListVisit } from "#web/components/blast-ui/list-restoration.ts";
import { DevTab } from "#web/components/launchpad/activity/DevTab.tsx";
import { YouTab } from "#web/components/launchpad/activity/YouTab.tsx";
import type { ActivityTab, CoinTradingActivity } from "./CoinPageParts.tsx";
import { holderPosts, holdersNotCounted, holderThesesQuery } from "./holder-theses-query.ts";
import { CoinHolders, CoinTraders, RecentTraders } from "./CoinPeople.tsx";
import { CoinVesting, VestedHolders } from "./PoolVestingPanel.tsx";
import { TradingCoinTheses } from "../theses/CoinTheses.tsx";
import { ThesesUnavailable } from "../theses/ThesisPages.tsx";
import { HOLDS_NOW, holderFigures } from "./thesis-stamp.ts";
import { PositionStamp } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { ThesisList, ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { holderRows } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { bxAgo } from "@blast/core/lib/format.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

/** `source`: the sale behind the coin, or the latest swaps of one launched elsewhere. `dev`: the wallet that made it, once known. */
export function usePoolActivity(coinType: string, symbol: string, source: string | ComponentProps<typeof RecentTraders>, dev: string | null): Omit<ComponentProps<typeof CoinTradingActivity>, "trades"> {
  const presaleId = typeof source === "string" ? source : null;
  return {
    counted: { coinType, older: presaleId ? { presale: presaleId } : { coin: coinType } },
    coin: true, lazy: !!presaleId, defaultTab: "trades",
    visit: useListVisit<ActivityTab>(), visitKey: "coin-activity:" + (presaleId ?? coinType),
    holders: <VestedHolders coinType={coinType}><CoinHolders coin={{ coinType, launchId: presaleId, symbol }} /></VestedHolders>,
    vestings: <CoinVesting coinType={coinType} presaleId={presaleId} symbol={symbol} />,
    top: typeof source === "string" ? <CoinTraders coin={{ coinType, launchId: source, symbol }} /> : <RecentTraders {...source} />,
    dev: dev ? <DevTab dev={dev} coinType={coinType} launchId={presaleId} presaleId={presaleId} /> : null,
    you: <YouTab presaleId={presaleId} />,
    posts: presaleId ? <HolderTheses coinType={coinType} /> : <IndexedTheses key={coinType} coinType={coinType} symbol={symbol} dev={dev} />,
  };
}

function IndexedTheses({ coinType, symbol, dev }: Readonly<{ coinType: string; symbol: string; dev?: string | null }>) {
  const read = useHolderTheses(coinType);
  return <TradingCoinTheses coinType={coinType} symbol={symbol} dev={dev} hasOlder={read.isPending || holderPosts(read.data?.holders ?? []).length > 0}
    older={(under) => <HolderThesesView coinType={coinType} read={read} after={under?.after} empty={under && "No theses yet"} />} />;
}

function useHolderTheses(coinType: string) {
  return useQuery({ ...holderThesesQuery(coinType), refetchInterval: askNameAgain, refetchOnWindowFocus: true }, useAppQueryClient());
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
  const sure = useSure([read.dataUpdatedAt])(read.dataUpdatedAt);
  const none = <EmptyState title={empty ?? "No holder theses yet"} />;
  if (read.data?.coin_type !== coinType) {
    if (after) return null;
    if (holdersNotCounted(coinType, read.error)) return none;
    return read.data || hasFailed(read) ? <ThesesUnavailable read={read} /> : <PendingPanel label="Loading theses" />;
  }
  const posts = holderPosts(read.data.holders)
    .sort((a, b) => (b.why_at_ms ?? 0) - (a.why_at_ms ?? 0));
  if (!posts.length) {
    if (after) return null;
    return empty === undefined && read.data.next_rank ? <EmptyState title="No theses from top holders" /> : none;
  }
  const list = { holders: read.data.holders, posts, nowMs: read.data.as_of.timestamp_ms + read.data.as_of.lag_ms };
  return <HolderThesisList {...list} stamped={after} sure={sure} />;
}

/**
 * Each holder's thesis as a feed row: who and when, the words, then the holding that backs them. Under the stamped
 * theses (`stamped`) the holding takes their columns, its rank and profit behind the tap. Without `sure` the names are too
 * old to stand: nobody is named, and no holding of theirs is told.
 */
function HolderThesisList({ holders, posts, nowMs, stamped = false, sure }: Readonly<{ sure: boolean; holders: readonly HomeHolderPosition[]; posts: readonly HomeHolderPosition[]; nowMs: number; stamped?: boolean }>) {
  const rows = holderRows(posts);
  return <ThesisList label="Holder theses">{posts.map((holder, index) =>
    <li key={holder.why_entry_id}><HolderThesis holder={holder} row={rows[index]!} rank={holders.indexOf(holder) + 1} nowMs={nowMs} stamped={stamped} sure={sure} /></li>)}</ThesisList>;
}

/** A viewer's own position while they hide their amounts. */
const VEILED = {
  profit: null, sub: undefined, stamp: { share: HIDDEN_AMOUNT, value: HIDDEN_AMOUNT },
  stats: [{ label: "Position", value: HIDDEN_AMOUNT }, { label: "Profit", value: HIDDEN_AMOUNT }],
} as const;

function authorOf({ actor }: HomeHolderPosition, { name, avatar, key }: ReturnType<typeof holderRows>[number], sure: boolean) {
  const account = actor.type === "account";
  if (account && !sure) return { avatar: <AvatarBall decorative name="?" empty />, author: <span>Unknown holder</span> };
  return { avatar: <AvatarBall decorative name={name} src={avatar} toneKey={key} />, author: <span className={account ? undefined : "mono"}>{name}</span> };
}

/** What they hold and made, beside their words, or after them where the row is `stamped`. */
function holdingOf(holder: HomeHolderPosition, row: ReturnType<typeof holderRows>[number], rank: number, { hidden, stamped }: Readonly<{ hidden: boolean; stamped: boolean }>) {
  const { profit, sub, stats, stamp } = hidden ? VEILED : {
    profit: row.profit, sub: row.share ? `${row.share} of supply` : undefined, stamp: holderFigures(holder),
    stats: [{ label: "Position", value: row.value }, { label: "Profit", value: row.profit?.text ?? null, tone: row.profit?.direction }],
  };
  if (!stamped) return { position: { title: rank > 0 ? `Holder #${rank}` : "Holder", sub, stats } };
  return { position: null, stamp: <PositionStamp label="Position now" figures={stamp} live={HOLDS_NOW}
    facts={[{ label: "Holder", value: `#${rank}` }, ...(profit ? [{ label: "Profit", value: profit.text }] : [])]} /> };
}

function HolderThesis({ holder, row, rank, nowMs, stamped, sure }: Readonly<{ sure: boolean; holder: HomeHolderPosition; row: ReturnType<typeof holderRows>[number]; rank: number; nowMs: number; stamped: boolean }>) {
  const hidden = useHidesOwn()(holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address);
  const at = holder.why_at_ms;
  // Their own words say who they are: once the name no longer stands, neither does what they hold and made.
  const gone = !sure && holder.actor.type === "account";
  return <ThesisPost
    {...authorOf(holder, row, sure)}
    time={at == null ? null : <DateStamp at={new Date(at).toISOString()} displayText={bxAgo(at, nowMs)} label="thesis time" />}
    body={holder.why ?? ""}
    {...(gone ? { position: null } : holdingOf(holder, row, rank, { hidden, stamped }))}
    rockets={holder.why_rockets ?? null}
  />;
}
