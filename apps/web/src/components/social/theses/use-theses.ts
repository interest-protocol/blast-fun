"use client";

import { useCallback, useMemo, useRef } from "react";
import { keepPreviousData, skipToken, useInfiniteQuery, useQuery, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { ThesisCard, ThesisFeed, ThesisPosted, ThesisTurn } from "@blast/core/web/contracts/coin-theses.ts";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { healsByItself } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { WHY_DELETED_TOAST, WHY_REPORTED_TOAST, deleteWhyFailureMessage, reportWhyFailureMessage } from "../post/why-client.ts";
import type { SocialApiOptions } from "../social-api.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import type { ThesisOrder } from "../app-home/app-home-model.ts";
import { deleteThesis, fetchThesesFollowing, fetchThesisFeed, fetchThesisTurn, reportThesis } from "./thesis-client.ts";
import { withPosted } from "./thesis-view.ts";

export type { ThesisOrder };

/** A list this old is read again on a return to it. Nothing polls: results come from live prices, and new words wait for the reader. */
const FEED_FRESH_MS = 60_000;

const signedOut = async () => null;
const scopeOf = (viewer: ReturnType<typeof useSocialViewer>) => viewer.sessionIdentity ?? viewer.callsign ?? "";
const cardsOf = (data: InfiniteData<ThesisFeed, string | null>) => data.pages.flatMap((page) => page.theses);

/** The theses over every coin, or on one, a page at a time; Following is the signed-in viewer's own. */
export function useThesisFeed(order: ThesisOrder, coinType?: string) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const scope = scopeOf(viewer);
  const mine = order === "following";
  const read = useInfiniteQuery({
    queryKey: mine ? queryKeys.me.thesesFollowing(scope) : queryKeys.home.theses(order, coinType),
    queryFn: ({ pageParam, signal }) => mine
      ? fetchThesesFollowing(viewer.getAccessToken ?? signedOut, pageParam ?? undefined, signal)
      : fetchThesisFeed(order, { coin: coinType, before: pageParam ?? undefined }, signal),
    select: cardsOf,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled: !mine || viewer.signedIn,
    // Another order on Home: the list stays until the new one is here, so the page under it does not jump twice.
    placeholderData: coinType === undefined ? keepPreviousData : undefined,
    staleTime: FEED_FRESH_MS,
    refetchOnWindowFocus: true,
    retryOnMount: (query) => healsByItself(query.state.error),
  }, client);
  const posted = usePostedThesis(scope);
  const theses = useMemo(() => {
    if (!read.data || order !== "new" || (coinType && posted?.coin.coin_type !== coinType)) return read.data;
    return withPosted(read.data, posted);
  }, [read.data, order, coinType, posted]);
  return { read, theses };
}

export type ThesesRead = ReturnType<typeof useThesisFeed>["read"];

/** The thesis this viewer posted last on this visit. */
function usePostedThesis(scope: string): ThesisCard | undefined {
  return useQuery<ThesisCard>({ queryKey: queryKeys.me.postedThesis(scope), queryFn: skipToken }, useAppQueryClient()).data;
}

/**
 * Whether the signed-in viewer may post now: null until it is known, else when their next turn comes, or `open`. Read
 * once a visit; each post writes the next one, and the clock opens it.
 */
export function useThesisTurn(active = true): Readonly<{ open: boolean; nextAtMs: number | null }> | null {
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
  if (!viewer.signedIn || !turn.data) return null;
  return next === null || next <= clock ? { open: true, nextAtMs: null } : { open: false, nextAtMs: next };
}

/** What a post, or a refusal that names the next turn, changes for every place that shows theses. */
export function useThesisWritten() {
  const client = useAppQueryClient();
  const scope = scopeOf(useSocialViewer());
  return useMemo(() => ({
    posted: ({ thesis, next_at_ms }: ThesisPosted) => {
      client.setQueryData<ThesisCard>(queryKeys.me.postedThesis(scope), thesis);
      client.setQueryData<ThesisTurn>(queryKeys.me.thesisTurn(scope), { next_at_ms });
    },
    /** Another tab or device posted: ask when the next turn is. */
    limited: () => void client.invalidateQueries({ queryKey: queryKeys.me.thesisTurn(scope) }),
  }), [client, scope]);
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
    /** Copies a link to the page; a blocked clipboard shows it to copy by hand. */
    share: (path: string) => {
      const link = `${window.location.origin}${path}`;
      return navigator.clipboard.writeText(link).then(() => true, () => { toast(link); return false; });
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
