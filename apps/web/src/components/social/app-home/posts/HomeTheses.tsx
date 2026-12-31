"use client";

import { useMemo, useState } from "react";

import { hasSlur } from "@blast/core/modules/social/create/coin-text-policy.ts";
import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { PostRows, PostSurface, ThesesLoading } from "#web/components/blast-ui/blocks/home/posts/PostsFrame.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { ThesisPages } from "../../theses/ThesisPages.tsx";
import { TradedThesis, type ThesisMarket, type ThesisPlace } from "../../theses/TradedThesis.tsx";
import { useHeldTheses, useThesisFeed, type ThesisOrder, type ThesesRead } from "../../theses/use-theses.ts";
import type { BoardCoin } from "./posts-model.ts";

/** The theses shown first and with each press of Show more: the trades under them stay a scroll away. */
const STEP = 12;

/** Home's theses in the picked order, a step at a time; the next page is read once the steps reach its end. */
export function useHomeTheses(order: ThesisOrder) {
  const { signedIn, sessionPending = false } = useSocialViewer();
  const { read, theses: written } = useThesisFeed(order);
  // Home's rule for coins (`clean-coins.ts`): one whose name or ticker the launch form refuses is on no list here.
  const theses = useMemo(() => written?.filter(({ coin }) => !hasSlur(coin)), [written]);
  const [open, setOpen] = useState({ order, count: STEP });
  const count = open.order === order ? open.count : STEP;
  const listed = useMemo(() => theses?.slice(0, count) ?? [], [theses, count]);
  const rows = useHeldTheses(listed, read.data?.readAtMs).theses ?? listed;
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

/** People's theses on Home: the words, what the coin did since, and its one-tap buy. */
export function HomeTheses({ theses, coinOf, ...place }: ThesisPlace & ThesisMarket & Readonly<{ theses: Theses; coinOf: (card: ThesisCard) => BoardCoin | undefined }>) {
  const { frame, grid = false } = place;
  const { rows, ready, guest, order, read, pages } = theses;
  if (!ready) return <ThesesLoading frame={frame} grid={grid} />;
  if (guest) return <GuestFollowing />;
  // A page of nothing but coins Home hides can have more behind it.
  if (!rows.length && !pages.hasNextPage) return <NoTheses order={order} read={read} />;
  return (
    <ThesisPages read={pages}>
      {rows.length ? (
        <PostSurface frame={frame} grid={grid}>
          <PostRows grid={grid}>
            {rows.map((card) => <TradedThesis card={card} coin={coinOf(card)} key={card.thesis_id} {...place} />)}
          </PostRows>
        </PostSurface>
      ) : null}
    </ThesisPages>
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
