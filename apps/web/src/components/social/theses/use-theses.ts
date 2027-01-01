"use client";

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { queryOptions, skipToken, useInfiniteQuery, useIsMutating, useMutation, useQuery, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { THESIS_HOLDINGS_MAX, type ThesisCard, type ThesisFeed, type ThesisHoldings, type ThesisPosted, type ThesisTurn } from "@blast/core/web/contracts/coin-theses.ts";
import { askNameAgain, NAME_MS, SURE_MS, useSure } from "#web/components/launchpad/activity/name-age.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { PublicError } from "#web/lib/errors.ts";
import { healsByItself, QueryTransientError, shouldRetry } from "#web/lib/query/client.ts";
import { hasFailed } from "#web/lib/query/failed-read.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinLink } from "#web/lib/coin-link.ts";
import { copyText } from "#web/lib/copy-text.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { readBoughtName } from "../coin-names/coin-names-client.ts";
import { WHY_DELETED_TOAST, WHY_REPORTED_TOAST, deleteWhyFailureMessage, reportWhyFailureMessage } from "../post/why-client.ts";
import type { ApiResult, SocialApiOptions } from "../social-api.ts";
import { useCaptureViewerScope, useSocialViewer } from "../SignInGate.tsx";
import type { ThesisOrder } from "../app-home/app-home-model.ts";
import { deleteThesis, fetchThesesFollowing, fetchThesisFeed, fetchThesisHoldings, fetchThesisTurn, positionUnseen, postThesis, reportThesis } from "./thesis-client.ts";
import { withOwn, type HeldThesis, type OwnTheses } from "./thesis-view.ts";

export type { ThesisOrder };

/** A list this old is read again on a return to it. Results come from live prices; only a coin's own page reads by itself. */
const FEED_FRESH_MS = 60_000;

const signedOut = async () => null;
type Viewer = ReturnType<typeof useSocialViewer>;
const scopeOf = (viewer: Viewer) => viewer.sessionIdentity ?? viewer.callsign ?? "";
/** Who is signed in: it changes with the account, never within one. */
export const useViewerScope = () => scopeOf(useSocialViewer());

const NOTHING_YET: OwnTheses = { deleted: new Set() };
/** And one this old however far the reader took it, so a position made private since does not stay on the page. */
const FEED_OLD_MS = 10 * 60_000;

/** A page of theses, and when it was read by this browser's clock. */
type Page = ThesisFeed & Readonly<{ readAtMs: number }>;
type Kept = Readonly<{ state: { data?: InfiniteData<Page, unknown>; dataUpdatedAt: number; isInvalidated: boolean } }>;
/** A list the reader took further is not read again page after page on every return: its results are live, and its new words can wait. */
const readAgain = ({ state }: Kept) => state.isInvalidated || (state.data?.pages.length ?? 0) < 2 || Date.now() - state.dataUpdatedAt > FEED_OLD_MS;
const listOf = ({ pages }: InfiniteData<Page, string | null>) => ({ theses: pages.flatMap((page) => page.theses), record: pages[0]?.record, readAtMs: pages[0]?.readAtMs ?? 0 });

/** What a list is about, where it is not every coin by everybody. */
type About = Readonly<{ coin: string } | { author: string }>;
const isAbout = (about: About | undefined, card: ThesisCard) =>
  !about || ("coin" in about ? card.coin.coin_type === about.coin : card.author.callsign === about.author);

/** The theses over every coin, on one, or by one author with their record, a page at a time; Following is the signed-in viewer's own, over every coin or on one. */
export function useThesisFeed(order: ThesisOrder, about?: About, wanted = true) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const scope = scopeOf(viewer);
  const mine = order === "following";
  const coin = about && "coin" in about ? about.coin : undefined;
  const read = useInfiniteQuery({
    queryKey: mine ? queryKeys.me.thesesFollowing.list(scope, coin) : queryKeys.home.theses(order, about),
    queryFn: async ({ pageParam, signal }): Promise<Page> => {
      const page = mine
        ? await fetchThesesFollowing(viewer.getAccessToken ?? signedOut, { coin, before: pageParam ?? undefined }, signal)
        : await fetchThesisFeed(order, { ...about, before: pageParam ?? undefined }, signal);
      return { ...page, readAtMs: Date.now() };
    },
    select: listOf,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled: wanted && (!mine || viewer.signedIn),
    // Between Home's two public orders the list stays until the new one is here, so the page under it does not jump
    // twice. Following is one viewer's own: it never stands in for another list, nor another for it.
    placeholderData: (previous, query) => mine || about || query?.queryKey[1] === "me" ? undefined : previous,
    staleTime: FEED_FRESH_MS,
    // On a coin's own page the author's holding stands beside a live price, so a sale since must reach it. A list the
    // reader took further waits for them to come back to it.
    refetchInterval: (query) => coin !== undefined && (query.state.data?.pages.length ?? 0) < 2 && pollInterval(FEED_FRESH_MS, query),
    refetchOnMount: readAgain,
    refetchOnWindowFocus: readAgain,
    refetchOnReconnect: readAgain,
    retryOnMount: (query) => healsByItself(query.state.error),
  }, client);
  const own = useOwnTheses(scope);
  // On one coin Top has it too: whoever just wrote looks for it there.
  const stands = (order === "new" || (order === "top" && coin !== undefined)) && own.posted !== undefined && isAbout(about, own.posted.card);
  const theses = useMemo(() => {
    if (!read.data) return undefined;
    // An older server answers Following for every coin at once. Under this coin's price another's thesis would be a lie.
    const about = coin === undefined ? read.data.theses : read.data.theses.filter((card) => coinKey(card.coin.coin_type) === coinKey(coin));
    return withOwn(about, stands ? own : { deleted: own.deleted }, read.data.readAtMs);
  }, [read.data, stands, own, coin]);
  // A post the list does not have yet is not in its count either.
  const record = read.data?.record;
  const added = stands && theses !== undefined && theses[0] === own.posted?.card;
  return { read, theses, record: record && added ? { ...record, theses: record.theses + 1 } : record };
}

export type ThesesRead = ReturnType<typeof useThesisFeed>["read"];

/**
 * The theses with what each author did since and, with `bags`, has in the coin and made on it. Both come only from this
 * viewer's own answer, and together: a list says one thing to everybody, so it can't know who blocked whom or stopped
 * sharing. Until that answer is here, when it failed, and once nobody has confirmed it for as long as a name stands
 * (`useSure`), a thesis shows no position. It is asked again as often as a name, or on a coin's own page, the one with
 * `bags`, as its list, and none is kept for a return to its list.
 *
 * Each time one question of at most `THESIS_HOLDINGS_MAX` theses, however far the reader took the list (`askedOf`).
 *
 * A 401 and a sign-out take them away at once: they were told to somebody who is not here any more.
 *
 * The viewer's own new thesis keeps the position its post was answered with until this read first has one for it. From
 * then on only this read speaks of it: an answer that leaves it out later brings the first word back to nobody.
 *
 * One exception, while the API is older than the route and refuses it: the list's own word stands, as long after
 * `listedAtMs` and after the last such refusal. It goes with the first release of that API. Once a server has answered,
 * its answers are the only ones: a refusal from an older one beside it is a failure like any other (`answering`), or the
 * list would show what the viewer was just not told.
 *
 * `checked`: of how many it is known now what their author did since; `enough`: of enough to say that none of those still
 * holds. `listOld`: the list has to be read again for it.
 */
type Said = Readonly<{ position?: HeldThesis["position"]; holding?: HeldThesis["holding"]; atMs: number }>;
/** What was said of each thesis, and when: every answer adds to the ones before. `byList`: the server refused the question. */
type Told = Readonly<{ said: ReadonlyMap<string, Said>; byList: boolean; atMs: number }>;
const NOTHING_ASKED: ThesisHoldings = { positions: {}, holdings: {} };
const NOTHING_TOLD: Told = { said: new Map(), byList: false, atMs: 0 };
/** A row the reader only scrolls past is not asked about. */
const SEEN_MS = 200;
/** Soon, and not in a tight loop while the answer is on its way. */
const ASK_NOW_MS = 100;
/** On its way back into view, one is asked about at once when the refresh it missed is over. A refresh takes up to a fifth longer than its time. */
const OVERDUE = 1.25;
/** For `all`, no more than this many are asked about at once, three questions. The refreshes bring the rest, and keep twice as many known. */
const AT_ONCE = 3 * THESIS_HOLDINGS_MAX;
/** The ceiling: whatever is missing, no question goes out early while this many did within one refresh's time, the failed ones too. */
const MOST_ASKS = 5;
/** Of each question, for the ones off screen that wait: a screen full of theses leaves them this many places. */
const OFF_SCREEN = 20;

/** The theses a list shows in its order, the ones of them on screen (null until the page has said so: any can be), and whether `all` have to be known. */
type Listed = Readonly<{ ids: readonly string[]; seen: ReadonlySet<string> | null; all: boolean }>;

/** What the next question asks about: the ones on screen and the ones not spoken of yet, or `all`. First the ones on screen that this refresh has not had yet, with room kept for the others, then those not spoken of for longest. */
function askedOf({ ids, seen, all }: Listed, said: Told["said"], everyMs: number): readonly string[] {
  const nowMs = Date.now();
  const saidMs = (id: string) => said.get(id)?.atMs ?? 0;
  const onScreen = (id: string) => !seen || seen.has(id);
  const due = (id: string) => nowMs - saidMs(id) >= everyMs / 2;
  const first = (id: string) => onScreen(id) && due(id);
  const oldest = ids.filter((id) => all || onScreen(id) || !said.has(id)).toSorted((a, b) => saidMs(a) - saidMs(b));
  const room = Math.min(OFF_SCREEN, oldest.filter((id) => due(id) && !onScreen(id)).length);
  return [...oldest.filter(first).slice(0, THESIS_HOLDINGS_MAX - room), ...oldest.filter((id) => !first(id))].slice(0, THESIS_HOLDINGS_MAX);
}

/** Whether the next question can't wait for its turn: one on screen has missed its refresh, or `all` have to be known and too few are. */
function waits({ ids, seen, all }: Listed, { byList, said }: Told, everyMs: number): boolean {
  if (byList) return false;
  const ago = (id: string) => Date.now() - (said.get(id)?.atMs ?? 0);
  return ids.some((id) => seen?.has(id) && ago(id) >= everyMs * OVERDUE)
    || (all && ids.filter((id) => ago(id) < SURE_MS).length < Math.min(ids.length, AT_ONCE));
}

/** The pages whose question a server has answered. */
const answering = new WeakSet<QueryClient>();

/** One question. Null while no server on this page has known it. */
async function askHoldings(client: QueryClient, ...question: Parameters<typeof fetchThesisHoldings>): Promise<ThesisHoldings | null> {
  const answer = await fetchThesisHoldings(...question);
  if (answer) answering.add(client);
  else if (answering.has(client)) throw new QueryTransientError("Blast is updating. Try again soon.", 503);
  return answer;
}

/** Asks about the theses a list shows, for `useHeldTheses`. */
function useTold(listed: Listed, bags: boolean) {
  const { ids, seen, all } = listed;
  const viewer = useSocialViewer();
  const scope = scopeOf(viewer);
  const client = useAppQueryClient();
  const everyMs = bags ? FEED_FRESH_MS : NAME_MS;
  // In one order, so a list that only moved is not a new question.
  const queryKey = queryKeys.me.thesisHoldings(scope, bags, useMemo(() => ids.toSorted(), [ids]));
  // As they are when the question goes out: the query can be told to ask again long after the render it came from.
  const now = useRef<Listed & Readonly<{ told?: Told }>>(listed);
  // When the last questions went out, whatever came of them.
  const asks = useRef<readonly number[]>([]);
  const mayAsk = () => asks.current.filter((atMs) => Date.now() - atMs < everyMs).length < MOST_ASKS;
  const read = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<Told> => {
      const { told, ...list } = now.current;
      const said = new Map(told?.said);
      const asked = askedOf(list, said, everyMs);
      asks.current = [...asks.current, Date.now()].slice(-MOST_ASKS);
      try {
        const answer = asked.length ? await askHoldings(client, viewer.getAccessToken ?? signedOut, asked, bags, signal) : NOTHING_ASKED;
        const atMs = Date.now();
        if (!answer) return { ...NOTHING_TOLD, byList: true, atMs };
        const posted = client.getQueryData<OwnTheses>(queryKeys.me.ownTheses(scope))?.posted?.card.thesis_id;
        if (posted && answer.positions?.[posted]) dropPostedPosition(client, scope);
        for (const id of asked) said.set(id, { position: answer.positions?.[id], holding: answer.holdings[id], atMs });
        return { said, byList: false, atMs };
      } catch (error) {
        // Whatever its body said, or could not say.
        if (error instanceof PublicError && error.httpStatus === 401) {
          // A longer list has nothing of its own yet: what it stands on goes too.
          client.setQueryData<Told>(queryKey, (told) => (told ?? now.current.told) && NOTHING_TOLD);
          dropPostedPosition(client, scope);
        }
        throw error;
      }
    },
    enabled: ids.length > 0 && !viewer.sessionPending && !viewer.signingOut,
    // While a longer list is asked about, the rows it had keep what they said. Never what another viewer was told.
    placeholderData: (previous, query) => query?.queryKey.includes(scope) ? previous : undefined,
    staleTime: FEED_FRESH_MS,
    gcTime: 0,
    retry: (failures, error) => mayAsk() && shouldRetry(failures, error),
    refetchInterval: (query) => {
      const { data, error } = query.state;
      if (data && !error && mayAsk() && waits(listed, data, everyMs)) return ASK_NOW_MS;
      return bags && !data?.byList ? pollInterval(FEED_FRESH_MS, query) : askNameAgain(query);
    },
    refetchOnWindowFocus: true,
  }, client);
  const { data } = read;
  useLayoutEffect(() => { now.current = { told: data, ids, seen, all }; }, [data, ids, seen, all]);
  return read;
}

/** `all`: every one of them has to be known, also off screen. `observe` goes on each row. */
export function useHeldTheses(theses: readonly ThesisCard[] | undefined, listedAtMs = 0, bags = false, all = false) {
  const ids = useMemo(() => (theses ?? []).map(({ thesis_id }) => thesis_id), [theses]);
  const [seen, observe] = useRowsInView(true, SEEN_MS);
  const read = useTold({ ids, seen, all }, bags);
  const viewer = useSocialViewer();
  const { posted } = useOwnTheses(scopeOf(viewer));
  const { said, byList, atMs: toldMs } = read.data ?? NOTHING_TOLD;
  const postedMs = posted?.atMs ?? 0;
  const lasts = useSure([...new Set([...said.values()].map(({ atMs }) => atMs)), toldMs, listedAtMs, postedMs]);
  const { signingOut } = viewer;
  const sure = (atMs: number) => !signingOut && lasts(atMs);
  const listOld = byList && !lasts(listedAtMs);
  const stands = byList && sure(toldMs) && !listOld;
  const own = sure(postedMs) ? posted?.card : undefined;
  const held = useMemo(() => theses?.map((card): HeldThesis => {
    if (byList) return stands ? card : { ...card, position: null };
    const told = said.get(card.thesis_id);
    const answer = told && !signingOut && lasts(told.atMs) ? told : undefined;
    const position = answer?.position ?? (own === card ? card.position : null);
    return { ...card, position, holding: bags && position ? answer?.holding : undefined };
  }), [said, byList, stands, signingOut, lasts, own, theses, bags]);
  const ofAll = stands ? ids.length : 0;
  const checked = byList ? ofAll : ids.filter((id) => sure(said.get(id)?.atMs ?? 0)).length;
  return { theses: held, read, observe, listOld, checked, enough: checked >= Math.min(ids.length, AT_ONCE) };
}

/** What this viewer did to their theses on this visit. */
function useOwnTheses(scope: string): OwnTheses {
  return useQuery<OwnTheses>({ queryKey: queryKeys.me.ownTheses(scope), queryFn: skipToken }, useAppQueryClient()).data ?? NOTHING_YET;
}

/** Forgets the position the viewer's new thesis was posted with. */
const dropPostedPosition = (client: QueryClient, scope: string) =>
  changeOwn(client, scope, (own) => own.posted?.card.position ? { ...own, posted: { ...own.posted, card: { ...own.posted.card, position: null } } } : own);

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
    if (!latest.current.signedIn) return;
    const turn = turnQuery(latest.current);
    // One read hours ago can have come since: it opens here, before any clock on the page has looked.
    client.setQueryData(turn.queryKey, (known) => known?.next_at_ms && known.next_at_ms <= Date.now() ? { next_at_ms: null } : known);
    void client.prefetchQuery(turn);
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
 * outcome. Only the viewer who pressed can send it: every attempt asks again who is signed in, also once it has the
 * token, and none waits for a connection that could come back to somebody else.
 */
export function useThesisPost(coinType: string, request: typeof postThesis = postThesis) {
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
      if (positionUnseen(result)) void client.invalidateQueries({ queryKey: queryKeys.me.thesisEligibility(scope, coinType) });
    }
  };
  const mutationKey = queryKeys.me.thesisPost(scope, coinKey(coinType) ?? coinType);
  const posting = useIsMutating({ mutationKey }, client) > 0;
  const { mutateAsync, data, variables } = useMutation({
    mutationKey,
    networkMode: "always",
    mutationFn: async (words: string): Promise<ApiResult<ThesisPosted>> => {
      const sameViewer = captureViewer();
      // Without a token a request would go out as whoever the page's session is by then: a refusal to give one stops it.
      const getAccessToken = async () => {
        const token = sameViewer() ? await (viewer.getAccessToken ?? signedOut)() : null;
        if (!sameViewer()) throw new Error(VIEWER_LEFT);
        return token;
      };
      const result = await request({ getAccessToken }, coinType, words).catch(() => ({ status: "error" }) as const);
      if (!sameViewer()) return { status: "error", code: VIEWER_LEFT };
      keep(result);
      return result;
    },
  }, client);
  return {
    post: mutateAsync,
    /** From any box of the coin: a second post would be told about the first one's. */
    posting,
    /** The words that went out from here. */
    sent: data?.status === "ok" ? variables : undefined,
  };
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
