"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { bxAgo, personName, servedUsd, shortDollars } from "@blast/core/lib/format.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { PositionStamp } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { ThesisList, ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { TradingCoinTheses } from "#web/components/social/bonding/PoolActivity.tsx";
import { discussionQuery } from "#web/components/social/coin-home/home-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** The theses of a presale's coin once it trades, over the ones written on commitments and trades. */
export function SaleTheses({ presaleId, coinType, symbol, nowMs }: Readonly<{ presaleId: string; coinType: string; symbol: string; nowMs: number }>) {
  const read = useInfiniteQuery(discussionQuery(presaleId), useAppQueryClient());
  const items = read.data?.pages.flatMap((page) => page.items) ?? [];
  function older(under?: Readonly<{ after: boolean }>) {
    if (items.length > 0) return <WrittenTheses items={items} nowMs={nowMs} />;
    if (under?.after) return null;
    if (read.isPending) return <PendingPanel label="Loading theses" />;
    if (read.isError) return <EmptyState title="Theses unavailable" action={<KitButton onClick={() => void read.refetch()}>Retry</KitButton>} />;
    return <EmptyState title="No theses yet" />;
  }
  return <TradingCoinTheses coinType={coinType} symbol={symbol} reading={items.length > 0} older={older} />;
}

const DID: Readonly<Record<string, string>> = { presale_commit: "In the presale", trade_buy: "Bought", trade_sell: "Sold" };

/** Each thesis as a row of the list above it: what its author paid or sold takes the position's columns. */
function WrittenTheses({ items, nowMs }: Readonly<{ items: readonly FeedItem[]; nowMs: number }>) {
  return <ThesisList label="Theses on trades">{items.map(({ entry_id, kind, actor, amounts, why, reactions, occurred_at_ms: at }) => {
    if (!actor || !why) return null;
    const account = actor.type === "account" ? actor : null;
    const usd = amounts?.usd ? shortDollars(servedUsd(amounts.usd, amounts.quote)) : null;
    return <li key={entry_id}>
      <ThesisPost
        avatar={account ? <AvatarBall decorative name={personName(account)} src={account.avatar_url} toneKey={account.callsign} /> : <AvatarBall decorative name={actor.short} toneKey={actor.address} />}
        author={account ? <Link href={account.path} title={`@${account.callsign}`}>{personName(account, "@")}</Link> : <span className="mono">{actor.short}</span>}
        verified={account?.verified}
        time={<DateStamp at={at} displayText={bxAgo(at, Math.max(at, nowMs))} label="thesis time" />}
        stamp={<PositionStamp label="Trade" figures={{ share: null, value: usd }} live={DID[kind] ? { text: DID[kind] } : null} facts={[]} />}
        body={why.text}
        rockets={reactions.rocket ?? null}
      />
    </li>;
  })}</ThesisList>;
}
