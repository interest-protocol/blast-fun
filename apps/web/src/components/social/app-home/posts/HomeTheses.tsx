"use client";

import { useMemo, useState } from "react";

import { hasSlur } from "@blast/core/modules/social/create/coin-text-policy.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { useHeldTheses, useThesisFeed, type ThesisOrder, type ThesesRead } from "../../theses/use-theses.ts";

/** The theses shown first and with each press of Show more. */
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
  const { theses: rows = listed, observe } = useHeldTheses(listed, read.data?.readAtMs);
  const loaded = theses?.length ?? 0;
  const guest = order === "following" && !signedIn;
  return {
    order, rows, observe, read,
    guest: guest && !sessionPending,
    /** The list has said what it has to say. */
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

/** Said in place of a feed with nothing in it. */
export function NoTheses({ order, read }: Readonly<{ order: ThesisOrder; read: ThesesRead }>) {
  const run = useShellActions();
  if (hasFailed(read)) {
    return <EmptyState role="alert" title="Theses did not load"
      action={<KitButton loading={read.isFetching} loadingLabel="Loading theses" onClick={() => void read.refetch()} size="lg">Retry</KitButton>} />;
  }
  if (order !== "following") return <HomeEmpty title="No theses yet" />;
  return <HomeEmpty title="No theses from people you follow"
    action={<KitButton onClick={() => run("openSearch", "people")} size="lg" variant="primary">Find traders</KitButton>} />;
}

export function GuestFollowing() {
  const signIn = useOpenSignIn();
  return <HomeEmpty title="See theses from people you follow" action={<KitButton onClick={signIn} size="lg" variant="primary">Sign in</KitButton>} />;
}
