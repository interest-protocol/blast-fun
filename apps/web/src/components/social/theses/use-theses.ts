"use client";

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { queryOptions, skipToken, useInfiniteQuery, useMutation, useQuery, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { ThesisCard, ThesisFeed, ThesisPosted, ThesisTurn } from "@blast/core/web/contracts/coin-theses.ts";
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
import type { ApiResult, SocialApiOptions } from "../social-api.ts";
import { useCaptureViewerScope, useSocialViewer } from "../SignInGate.tsx";
import type { ThesisOrder } from "../app-home/app-home-model.ts";
import { deleteThesis, fetchThesesFollowing, fetchThesisFeed, fetchThesisTurn, postThesis, reportThesis } from "./thesis-client.ts";
import { withOwn, type OwnTheses } from "./thesis-view.ts";

export type { ThesisOrder };

/** A list this old is read again on a return to it. Nothing polls: results come from live prices, and new words wait for the reader. */
const FEED_FRESH_MS = 60_000;

const signedOut = async () => null;
type Viewer = ReturnType<typeof useSocialViewer>;
const scopeOf = (viewer: Viewer) => viewer.sessionIdentity ?? viewer.callsign ?? "";
/** Who is signed in: it changes with the account, never within one. */
export const useViewerScope = () => scopeOf(useSocialViewer());

const NOTHING_YET: OwnTheses = { deleted: new Set() };
/** A list the reader took further is not read again page after page: its results are live, and its new words wait for the next visit. */
const readAgain = ({ state }: Readonly<{ state: { data?: InfiniteData<ThesisFeed, unknown> } }>) => (state.data?.pages.length ?? 0) < 2;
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
    queryKey: mine ? queryKeys.me.thesesFollowing.list(scope) : queryKeys.home.theses(order, about),
    queryFn: ({ pageParam, signal }) => mine
      ? fetchThesesFollowing(viewer.getAccessToken ?? signedOut, pageParam ?? undefined, signal)
      : fetchThesisFeed(order, { ...about, before: pageParam ?? undefined }, signal),
    select: listOf,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled: !mine || viewer.signedIn,
    // Between Home's two public orders the list stays until the new one is here, so the page under it does not jump
    // twice. Following is one viewer's own: it never stands in for another list, nor another for it.
    placeholderData: (previous, query) => mine || about || query?.queryKey[1] === "me" ? undefined : previous,
    staleTime: FEED_FRESH_MS,
    refetchOnMount: readAgain,
    refetchOnWindowFocus: readAgain,
    retryOnMount: (query) => healsByItself(query.state.error),
  }, client);
  const own = useOwnTheses(scope);
  const stands = order === "new" && own.posted !== undefined && isAbout(about, own.posted.card);
  const theses = useMemo(() => read.data && withOwn(read.data.theses, stands ? own : { deleted: own.deleted }, read.dataUpdatedAt), [read.data, read.dataUpdatedAt, stands, own]);
  // A post the list does not have yet is not in its count either.
  const record = read.data?.record;
  const added = stands && theses !== undefined && theses[0] === own.posted?.card;
  return { read, theses, record: record && added ? { ...record, theses: record.theses + 1 } : record };
}

export type ThesesRead = ReturnType<typeof useThesisFeed>["read"];

/** What this viewer did to their theses on this visit. */
function useOwnTheses(scope: string): OwnTheses {
  return useQuery<OwnTheses>({ queryKey: queryKeys.me.ownTheses(scope), queryFn: skipToken }, useAppQueryClient()).data ?? NOTHING_YET;
}

const changeOwn = (client: QueryClient, scope: string, change: (own: OwnTheses) => OwnTheses) =>
  client.setQueryData<OwnTheses>(queryKeys.me.ownTheses(scope), (own = NOTHING_YET) => change(own));

/** When the viewer may post next: read once a visit, and each post writes the next one. */
const turnQuery = (viewer: Viewer) => queryOptions<ThesisTurn>({
  queryKey: queryKeys.me.thesisTurn(scopeOf(viewer)),
  queryFn: ({ signal }) => fetchThesisTurn(viewer.getAccessToken ?? signedOut, signal),
  staleTime: Infinity,
  gcTime: Infinity,
});

/** Reads the turn as a buy is sent, so the message that confirms it can ask at once. */
export function useWarmThesisTurn(): () => void {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const latest = useRef(viewer);
  useLayoutEffect(() => { latest.current = viewer; }, [viewer]);
  return useCallback(() => {
    if (latest.current.signedIn) void client.prefetchQuery(turnQuery(latest.current));
  }, [client]);
}

/**
 * Whether the signed-in viewer may post now, or when they next may: undefined until it is known, null when it could not
 * be read. The clock opens it.
 */
export function useThesisTurn(active = true): Readonly<{ open: true } | { open: false; nextAtMs: number }> | null | undefined {
  const viewer = useSocialViewer();
  const turn = useQuery({ ...turnQuery(viewer), enabled: active && viewer.signedIn }, useAppQueryClient());
  const next = turn.data?.next_at_ms ?? null;
  const clock = useBoundaryClock(next, turn.dataUpdatedAt);
  if (!viewer.signedIn || hasFailed(turn)) return null;
  if (!turn.data) return undefined;
  return next === null || next <= clock ? { open: true } : { open: false, nextAtMs: next };
}

/** The viewer who pressed Post is gone: nothing more is sent, and nobody else is told. */
export const VIEWER_LEFT = "owner_changed";

/**
 * Posts a thesis on the coin, and puts what the answer changes in every place that shows theses. It resolves with every
 * outcome. Only the viewer who pressed can send it: every attempt asks again who is signed in.
 */
export function useThesisPost(coinType: string, post: typeof postThesis = postThesis) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const captureViewer = useCaptureViewerScope();
  const scope = scopeOf(viewer);
  const keep = (result: ApiResult<ThesisPosted>) => {
    if (result.status === "ok") {
      const { thesis: card, next_at_ms } = result.body;
      changeOwn(client, scope, (own) => ({ ...own, posted: { card, atMs: Date.now() } }));
      client.setQueryData<ThesisTurn>(queryKeys.me.thesisTurn(scope), { next_at_ms });
    } else if (result.status === "refused") {
      // The answer is newer than what opened the box: another tab may have posted, or the position is not there yet.
      if (result.code === "thesis_limit") void client.invalidateQueries({ queryKey: queryKeys.me.thesisTurn(scope) });
      if (result.code === "not_eligible" || result.code === "position_syncing") void client.invalidateQueries({ queryKey: queryKeys.me.thesisEligibility(scope, coinType) });
    }
  };
  return useMutation({
    mutationFn: async (words: string): Promise<ApiResult<ThesisPosted>> => {
      const sameViewer = captureViewer();
      // Without a token a request would go out as whoever the page's session is by then: a refusal to give one stops it.
      const getAccessToken = () => sameViewer() ? (viewer.getAccessToken ?? signedOut)() : Promise.reject(new Error(VIEWER_LEFT));
      const result = await post({ getAccessToken }, coinType, words).catch(() => ({ status: "error" }) as const);
      if (!sameViewer()) return { status: "error", code: VIEWER_LEFT };
      keep(result);
      return result;
    },
  }, client);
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
      changeOwn(client, scope, (own) => ({ ...own, deleted: new Set(own.deleted).add(thesisId) }));
      return WHY_DELETED_TOAST;
    }),
    report: (thesisId: string) => void run(async (options) => {
      const result = await reportThesis(options, thesisId).catch(() => ({ status: "error" }) as const);
      return result.status === "ok" ? WHY_REPORTED_TOAST : reportWhyFailureMessage(result);
    }),
  }), [client, run, scope, toast]);
}
