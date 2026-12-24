"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { bxAgo, servedUsd, shortDollars } from "@blast/core/lib/format.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { PositionStamp, type StampFigures } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { ThesisList, ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { OlderTheses } from "#web/components/social/theses/ThesisPages.tsx";
import { TradingCoinTheses } from "#web/components/social/theses/CoinTheses.tsx";
import { thesisAuthor, walletAuthor } from "#web/components/social/theses/thesis-author.tsx";
import { stampAmount } from "#web/components/social/bonding/thesis-stamp.ts";
import { discussionQuery } from "#web/components/social/coin-home/home-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** The theses of a presale's coin once it trades, over the ones written on commitments and trades. */
export function SaleTheses({ presaleId, coinType, symbol, nowMs }: Readonly<{ presaleId: string; coinType: string; symbol: string; nowMs: number }>) {
  const read = useInfiniteQuery(discussionQuery(presaleId), useAppQueryClient());
  const items = read.data?.pages.flatMap((page) => page.items) ?? [];
  return <TradingCoinTheses coinType={coinType} symbol={symbol} hasOlder={read.isPending || read.hasNextPage || items.length > 0}
    older={(under) => <OlderTheses read={read} under={under} rows={items.length > 0 ? <WrittenTheses items={items} nowMs={nowMs} /> : null} />} />;
}

const DID: Readonly<Record<string, string>> = { presale_commit: "In the presale", trade_buy: "Bought", trade_sell: "Sold", presale_claim: "Claimed" };

/** What the author's trade was worth. A claim pays nothing, so it says the tokens. */
function figuresOf({ kind, amounts, presale }: FeedItem): StampFigures {
  if (kind === "presale_claim" && amounts?.tokens && presale) return { words: `${stampAmount({ atoms: amounts.tokens, decimals: presale.decimals })} ${presale.symbol.replace(/^\$/, "")}` };
  return { share: null, value: amounts?.usd ? shortDollars(servedUsd(amounts.usd, amounts.quote)) : null };
}

/** Each thesis as a row of the list above it: what its author paid or sold takes the position's columns. */
function WrittenTheses({ items, nowMs }: Readonly<{ items: readonly FeedItem[]; nowMs: number }>) {
  return <ThesisList label="Theses on trades">{items.map((item) => {
    const { entry_id, kind, actor, why, reactions, occurred_at_ms: at } = item;
    if (!actor || !why) return null;
    return <li key={entry_id}>
      <ThesisPost
        {...(actor.type === "address" ? walletAuthor(actor.address) : thesisAuthor(actor))}
        time={<DateStamp at={at} displayText={bxAgo(at, Math.max(at, nowMs))} label="trade time" />}
        stamp={<PositionStamp label="Trade" figures={figuresOf(item)} live={DID[kind] ? { text: DID[kind] } : null} facts={[]} />}
        body={why.text}
        rockets={reactions.rocket ?? null}
      />
    </li>;
  })}</ThesisList>;
}
