"use client";

import { useState } from "react";

import { PostBuy } from "#web/components/blast-ui/blocks/home/posts/PostBuy.tsx";
import type { PostFrame } from "#web/components/blast-ui/blocks/home/posts/PostParts.tsx";

import type { BoardCoin } from "../app-home/posts/posts-model.ts";
import type { useCoinMarket } from "../app-home/posts/use-coin-market.ts";
import type { ThesisObserver } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { ThesisRow } from "./ThesisRow.tsx";
import { thesisCoinHref, type HeldThesis } from "./thesis-view.ts";

export type ThesisMarket = ReturnType<typeof useCoinMarket>;
/** Where a list of theses stands: a grid's cards open in place. */
export type ThesisPlace = Readonly<{ frame: PostFrame; grid?: boolean; nowMs: number }>;

/** A thesis in a list over many coins: it names its coin, with the live result and the one-tap buy. `coin` is that coin once it is read. */
export function TradedThesis({ card, coin, frame, grid, nowMs, market, buyCoin, observe }: ThesisPlace & ThesisMarket & Readonly<{ card: HeldThesis; coin: BoardCoin | undefined; observe: ThesisObserver }>) {
  const [open, setOpen] = useState(false);
  const now = coin && market(coin);
  const href = now?.view.href ?? thesisCoinHref(card.coin);
  const sell = now?.live.sell;
  return (
    <ThesisRow card={card} coin={{ frame, href }} dev={coin?.row.creator?.callsign === card.author.callsign} figures={now?.usd} nowMs={nowMs} observe={observe}
      press={grid ? { open, onOpen: () => setOpen(!open), frame } : undefined}
      buy={now && coin ? (
        <PostBuy frame={frame} name={card.coin.name} onBuy={(dialog) => buyCoin(coin, href, dialog)} quickBuy={now.live.buy} quickSell={sell?.held ? sell : undefined} />
      ) : null} />
  );
}
