"use client";

import { useCallback, useMemo, useRef } from "react";
import { keepPreviousData, skipToken, useInfiniteQuery, useMutation, useQuery, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { ThesisCard, ThesisFeed, ThesisTurn } from "@blast/core/web/contracts/coin-theses.ts";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { healsByItself } from "#web/lib/query/client.ts";
import { hasFailed } from "#web/lib/query/failed-read.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinLink } from "#web/lib/coin-link.ts";
import { copyText } from "#web/lib/copy-text.ts";
import { readBoughtName } from "../coin-names/coin-names-client.ts";
import { WHY_DELETED_TOAST, WHY_REPORTED_TOAST, deleteWhyFailureMessage, reportWhyFailureMessage } from "../post/why-client.ts";
import type { SocialApiOptions } from "../social-api.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import type { ThesisOrder } from "../app-home/app-home-model.ts";
import { deleteThesis, fetchThesesFollowing, fetchThesisFeed, fetchThesisTurn, postThesis, reportThesis } from "./thesis-client.ts";
import { withPosted } from "./thesis-view.ts";

export type { ThesisOrder };

/** A list this old is read again on a return to it. Nothing polls: results come from live prices, and new words wait for the reader. */
const FEED_FRESH_MS = 60_000;

const signedOut = async () => null;
const scopeOf = (viewer: ReturnType<typeof useSocialViewer>) => viewer.sessionIdentity ?? viewer.callsign ?? "";
const listOf = (data: InfiniteData<ThesisFeed, string | null>) => ({ theses: data.pages.flatMap((page) => page.theses), record: data.pages[0]?.record });

/** What a list is about, where it is not every coin by everybody. */
type About = Readonly<{ coin: string } | { author: string }>;
const isAbout = (about: About | undefined, card: ThesisCard) =>
  !about || ("coin" in about ? card.coin.coin_type === about.coin : card.author.callsign === about.author);

/** The theses over every coin, on one, or by one author with their record, a page at a time; Following is the signed-in viewer's own. */
export function useThesisFeed(order: ThesisOrder, about?: About) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const scope = scopeOf(viewer);
  const mine = order === "following";
  const read = useInfiniteQuery({
    queryKey: mine ? queryKeys.me.thesesFollowing(scope) : queryKeys.home.theses(order, about),
    queryFn: ({ pageParam, signal }) => mine
      ? fetchThesesFollowing(viewer.getAccessToken ?? signedOut, pageParam ?? undefined, signal)
      : fetchThesisFeed(order, { ...about, before: pageParam ?? undefined }, signal),
    select: listOf,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled: !mine || viewer.signedIn,
    // Another order on Home: the list stays until the new one is here, so the page under it does not jump twice.
    placeholderData: about ? undefined : keepPreviousData,
    staleTime: FEED_FRESH_MS,
    refetchOnWindowFocus: true,
    retryOnMount: (query) => healsByItself(query.state.error),
  }, client);
  const posted = usePostedThesis(scope);
  const mayStand = order === "new" && posted !== undefined && isAbout(about, posted);
  const theses = useMemo(() => read.data && (mayStand ? withPosted(read.data.theses, posted) : read.data.theses), [read.data, mayStand, posted]);
  return { read, theses, record: read.data?.record };
}

export type ThesesRead = ReturnType<typeof useThesisFeed>["read"];

/** The thesis this viewer posted last on this visit. */
function usePostedThesis(scope: string): ThesisCard | undefined {
  return useQuery<ThesisCard>({ queryKey: queryKeys.me.postedThesis(scope), queryFn: skipToken }, useAppQueryClient()).data;
}

/**
 * Whether the signed-in viewer may post now, or when they next may: undefined until it is known, null when it could not
 * be read. Read once a visit; each post writes the next one, and the clock opens it.
 */
export function useThesisTurn(active = true): Readonly<{ open: true } | { open: false; nextAtMs: number }> | null | undefined {
  const viewer = useSocialViewer();
  const turn = useQuery<ThesisTurn>({
    queryKey: queryKeys.me.thesisTurn(scopeOf(viewer)),
    queryFn: ({ signal }) => fetchThesisTurn(viewer.getAccessToken ?? signedOut, signal),
    enabled: active && viewer.signedIn,
    staleTime: Infinity,
    gcTime: Infinity,
  }, useAppQueryClient());
  const next = turn.data?.next_at_ms ?? null;
  const clock = useBoundaryClock(next, turn.dataUpdatedAt);
  if (!viewer.signedIn || hasFailed(turn)) return null;
  if (!turn.data) return undefined;
  return next === null || next <= clock ? { open: true } : { open: false, nextAtMs: next };
}

/** Posts a thesis on the coin, and puts what the answer changes in every place that shows theses. It resolves with every outcome. */
export function useThesisPost(coinType: string, post: typeof postThesis = postThesis) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const scope = scopeOf(viewer);
  return useMutation({
    mutationFn: (words: string) => post({ getAccessToken: viewer.getAccessToken ?? signedOut }, coinType, words).catch(() => ({ status: "error" }) as const),
    onSuccess: (result) => {
      if (result.status === "ok") {
        client.setQueryData<ThesisCard>(queryKeys.me.postedThesis(scope), result.body.thesis);
        client.setQueryData<ThesisTurn>(queryKeys.me.thesisTurn(scope), { next_at_ms: result.body.next_at_ms });
      } else if (result.status === "refused") {
        // The answer is newer than what opened the box: another tab may have posted, or the position is not there yet.
        if (result.code === "thesis_limit") void client.invalidateQueries({ queryKey: queryKeys.me.thesisTurn(scope) });
        if (result.code === "not_eligible" || result.code === "position_syncing") void client.invalidateQueries({ queryKey: queryKeys.me.thesisEligibility(scope, coinType) });
      }
    },
  }, client);
}

/** Takes a deleted thesis out of every list on this page. */
function dropThesis(client: QueryClient, scope: string, thesisId: string) {
  const without = (data: InfiniteData<ThesisFeed> | undefined) => data && {
    ...data, pages: data.pages.map((page) => ({ ...page, theses: page.theses.filter((thesis) => thesis.thesis_id !== thesisId) })),
  };
  for (const queryKey of [queryKeys.home.theses("top"), queryKeys.home.theses("new"), queryKeys.me.thesesFollowing(scope)]) {
    client.setQueriesData<InfiniteData<ThesisFeed>>({ queryKey }, without);
  }
  client.removeQueries({ queryKey: queryKeys.me.postedThesis(scope), predicate: ({ state }) => (state.data as ThesisCard | undefined)?.thesis_id === thesisId });
}

/** Share on any thesis, Report on somebody else's, Delete on one's own. The last two say how it went in a toast. */
export function useThesisActions() {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const toast = useToast();
  const busy = useRef(false);
  const { getAccessToken = signedOut } = viewer;
  const scope = scopeOf(viewer);
  const run = useCallback(async (write: (options: SocialApiOptions) => Promise<string>) => {
    if (busy.current) return;
    busy.current = true;
    toast(await write({ getAccessToken }).finally(() => { busy.current = false; }));
  }, [getAccessToken, toast]);
  return useMemo(() => ({
    /** Copies the link of the thesis's coin, by the name bought for it when it has one; a blocked clipboard shows it to copy by hand. */
    share: (coin: ThesisCard["coin"], page: string) => {
      const link = readBoughtName(client, coin.presale_id ?? coin.coin_type).then((name) => coinLink(name, page));
      return copyText(link).then(() => true, async () => { toast(await link); return false; });
    },
    remove: (thesisId: string) => void run(async (options) => {
      const result = await deleteThesis(options, thesisId).catch(() => ({ status: "error" }) as const);
      if (result.status !== "ok") return deleteWhyFailureMessage(result);
      dropThesis(client, scope, thesisId);
      return WHY_DELETED_TOAST;
    }),
    report: (thesisId: string) => void run(async (options) => {
      const result = await reportThesis(options, thesisId).catch(() => ({ status: "error" }) as const);
      return result.status === "ok" ? WHY_REPORTED_TOAST : reportWhyFailureMessage(result);
    }),
  }), [client, run, scope, toast]);
}
