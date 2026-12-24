"use client";

import { useMemo, useState } from "react";

import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { PostBuy } from "#web/components/blast-ui/blocks/home/posts/PostBuy.tsx";
import { WellMark, type PostFrame } from "#web/components/blast-ui/blocks/home/posts/PostParts.tsx";
import { PostPlaceholders, PostRows, PostSurface } from "#web/components/blast-ui/blocks/home/posts/PostsFrame.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { ThesisPages } from "../../theses/ThesisPages.tsx";
import { ThesisRow, thesisCoinHref } from "../../theses/ThesisRow.tsx";
import { useThesisFeed, type ThesisOrder, type ThesesRead } from "../../theses/use-theses.ts";
import type { BoardCoin } from "./posts-model.ts";
import type { useCoinMarket } from "./use-coin-market.ts";

/** The theses shown first and with each press of Show more: the trades under them stay a scroll away. */
const STEP = 12;

/** Home's theses in the picked order, a step at a time; the next page is read once the steps reach its end. */
export function useHomeTheses(order: ThesisOrder) {
  const { signedIn, sessionPending = false } = useSocialViewer();
  const { read, theses } = useThesisFeed(order);
  const [open, setOpen] = useState({ order, count: STEP });
  const count = open.order === order ? open.count : STEP;
  const rows = useMemo(() => theses?.slice(0, count) ?? [], [theses, count]);
  const loaded = theses?.length ?? 0;
  const guest = order === "following" && !signedIn;
  return {
    order, rows, read,
    guest: guest && !sessionPending,
    /** The list has said what it has to say, so what stands under it can come. */
    ready: guest ? !sessionPending : theses !== undefined || hasFailed(read),
    pages: {
      hasNextPage: loaded > count || read.hasNextPage,
      isFetchingNextPage: read.isFetchingNextPage && loaded <= count,
      isFetchNextPageError: read.isFetchNextPageError,
      fetchNextPage: () => {
        setOpen({ order, count: count + STEP });
        if (loaded < count + STEP && read.hasNextPage) void read.fetchNextPage();
      },
    },
  };
}

type Theses = ReturnType<typeof useHomeTheses>;
type Market = ReturnType<typeof useCoinMarket>;
type Place = Readonly<{ frame: PostFrame; grid: boolean; nowMs: number }>;

/** People's theses on Home: the words, what the coin did since, and its one-tap buy. */
export function HomeTheses({ theses, coinOf, ...place }: Place & Market & Readonly<{ theses: Theses; coinOf: (card: ThesisCard) => BoardCoin | undefined }>) {
  const { frame, grid } = place;
  const { rows, ready, guest, order, read, pages } = theses;
  if (!ready) return <PostSurface frame={frame} grid={grid}><PostPlaceholders count={4} grid={grid} label="Loading theses" /></PostSurface>;
  if (guest) return <GuestFollowing />;
  if (!rows.length) return <NoTheses order={order} read={read} />;
  return (
    <ThesisPages read={pages}>
      <PostSurface frame={frame} grid={grid}>
        <PostRows grid={grid}>
          {rows.map((card) => <HomeThesis card={card} coin={coinOf(card)} key={card.thesis_id} {...place} />)}
        </PostRows>
      </PostSurface>
    </ThesisPages>
  );
}

function HomeThesis({ card, coin, frame, grid, nowMs, market, buyCoin }: Place & Market & Readonly<{ card: ThesisCard; coin: BoardCoin | undefined }>) {
  const [open, setOpen] = useState(false);
  const now = coin && market(coin);
  const { symbol, icon_url: logo, coin_type: toneKey, name } = card.coin;
  const href = now?.view.href ?? thesisCoinHref(card.coin);
  const sell = now?.live.sell;
  return (
    <ThesisRow card={card} figures={now?.usd} nowMs={nowMs}
      coin={{ href, mark: <WellMark coin={{ logo, symbol, toneKey }} frame={frame} /> }}
      press={grid ? { open, onOpen: () => setOpen(!open), frame } : undefined}
      buy={now && coin ? (
        <PostBuy frame={frame} handlers={{ onBuy: (_id, dialog = false) => buyCoin(coin, href, dialog) }}
          post={{ id: card.thesis_id, coin: { name }, quickBuy: now.live.buy, ...(sell?.held ? { quickSell: sell } : {}) }} />
      ) : null} />
  );
}

function NoTheses({ order, read }: Readonly<{ order: ThesisOrder; read: ThesesRead }>) {
  const run = useShellActions();
  if (hasFailed(read)) {
    return <EmptyState role="alert" title="Theses did not load"
      action={<KitButton loading={read.isFetching} loadingLabel="Loading theses" onClick={() => void read.refetch()} size="lg">Retry</KitButton>} />;
  }
  if (order !== "following") return <HomeEmpty title="No theses yet" />;
  return <HomeEmpty title="No theses from people you follow"
    action={<KitButton onClick={() => run("openSearch", "people")} size="lg" variant="primary">Find traders</KitButton>} />;
}

function GuestFollowing() {
  const signIn = useOpenSignIn();
  return <HomeEmpty title="See theses from people you follow" action={<KitButton onClick={signIn} size="lg" variant="primary">Sign in</KitButton>} />;
}
