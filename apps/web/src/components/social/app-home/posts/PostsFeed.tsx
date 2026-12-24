"use client";

import { useMemo, type ReactNode } from "react";

import { PostsPanel, type PostsPanelProps } from "#web/components/blast-ui/blocks/home/posts/PostsPanel.tsx";

import { HomeTheses, useHomeTheses } from "./HomeTheses.tsx";
import { boardCoinKey } from "./posts-model.ts";
import type { CoinMarketInput } from "./use-coin-market.ts";
import { useHomePosts } from "./use-home-posts.ts";
import { useBoardCoins, useThesisCoins } from "./use-post-coins.ts";

export type HomePostsProps = CoinMarketInput & Readonly<Pick<PostsPanelProps, "frame" | "view">>;
export type PostsFeedProps = HomePostsProps & Readonly<{
  /** The phone's order switch, over the theses it orders. */
  order?: ReactNode;
}>;

/** The Theses tab: what people wrote about their coins, then the latest trades, all live. */
export function PostsFeed({ frame, view, order, ...input }: PostsFeedProps) {
  const theses = useHomeTheses(input.home.theses);
  const coins = useThesisCoins(theses.rows, useBoardCoins());
  const rows = useMemo(() => theses.rows.flatMap(({ coin }) => coins.get(boardCoinKey(coin))?.row ?? []), [theses.rows, coins]);
  const { trades, market, buyCoin } = useHomePosts(input, rows);
  const list = (
    <>
      {order}
      <HomeTheses buyCoin={buyCoin} coinOf={({ coin }) => coins.get(boardCoinKey(coin))} frame={frame} grid={frame === "desktop" && view === "grid"}
        market={market} nowMs={input.nowMs} theses={theses} />
    </>
  );
  return <PostsPanel {...trades} frame={frame} theses={{ list, ready: theses.ready }} view={view} />;
}
