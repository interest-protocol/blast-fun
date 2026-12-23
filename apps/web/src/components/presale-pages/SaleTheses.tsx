"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { bxAgo, servedUsd, shortDollars } from "@blast/core/lib/format.ts";
import type { FeedItem, FeedItemActor } from "@blast/core/web/contracts/items.ts";
import { PositionStamp, type StampFigures } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { ThesisList, ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { EarlierFailed, ThesisPages } from "#web/components/social/bonding/ListedTheses.tsx";
import { TradingCoinTheses } from "#web/components/social/bonding/PoolActivity.tsx";
import { thesisAuthor } from "#web/components/social/bonding/thesis-author.tsx";
import { stampAmount } from "#web/components/social/bonding/thesis-stamp.ts";
import { discussionQuery } from "#web/components/social/coin-home/home-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** The theses of a presale's coin once it trades, over the ones written on commitments and trades. */
export function SaleTheses({ presaleId, coinType, symbol, nowMs }: Readonly<{ presaleId: string; coinType: string; symbol: string; nowMs: number }>) {
  const read = useInfiniteQuery(discussionQuery(presaleId), useAppQueryClient());
  const items = read.data?.pages.flatMap((page) => page.items) ?? [];
  function older(under?: Readonly<{ after: boolean }>) {
    // A page can come back empty with more behind it, so its button does not wait for a row.
    if (items.length > 0 || read.hasNextPage) return <ThesisPages read={read} more="Show earlier theses">{items.length > 0 ? <WrittenTheses items={items} nowMs={nowMs} /> : null}</ThesisPages>;
    if (under?.after) return read.isError ? <EarlierFailed onRetry={() => void read.refetch()} /> : null;
    if (read.isPending) return <PendingPanel label="Loading theses" />;
    if (read.isError) return <EmptyState role="alert" title="Theses unavailable" action={<KitButton onClick={() => void read.refetch()}>Retry</KitButton>} />;
    return <EmptyState title="No theses yet" />;
  }
  return <TradingCoinTheses coinType={coinType} symbol={symbol} reading={items.length > 0} older={older} />;
}

const DID: Readonly<Record<string, string>> = { presale_commit: "In the presale", trade_buy: "Bought", trade_sell: "Sold", presale_claim: "Claimed" };

/** What the author's trade was worth. A claim pays nothing, so it says the tokens. */
function figuresOf({ kind, amounts, presale }: FeedItem): StampFigures {
  if (kind === "presale_claim" && amounts?.tokens && presale) return { words: `${stampAmount({ atoms: amounts.tokens, decimals: presale.decimals })} ${presale.symbol.replace(/^\$/, "")}` };
  return { share: null, value: amounts?.usd ? shortDollars(servedUsd(amounts.usd, amounts.quote)) : null };
}

function authorOf(actor: FeedItemActor) {
  if (actor.type === "address") return {
    avatar: <AvatarBall decorative name={actor.short} toneKey={actor.address} />,
    author: <span className="mono">{actor.short}</span>,
  };
  return thesisAuthor(actor);
}

/** Each thesis as a row of the list above it: what its author paid or sold takes the position's columns. */
function WrittenTheses({ items, nowMs }: Readonly<{ items: readonly FeedItem[]; nowMs: number }>) {
  return <ThesisList label="Theses on trades">{items.map((item) => {
    const { entry_id, kind, actor, why, reactions, occurred_at_ms: at } = item;
    if (!actor || !why) return null;
    return <li key={entry_id}>
      <ThesisPost
        {...authorOf(actor)}
        time={<DateStamp at={at} displayText={bxAgo(at, Math.max(at, nowMs))} label="trade time" />}
        stamp={<PositionStamp label="Trade" figures={figuresOf(item)} live={DID[kind] ? { text: DID[kind] } : null} facts={[]} />}
        body={why.text}
        rockets={reactions.rocket ?? null}
      />
    </li>;
  })}</ThesisList>;
}
