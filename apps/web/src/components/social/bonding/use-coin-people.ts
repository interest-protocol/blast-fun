"use client";

import { useInfiniteQuery, useQueries, type InfiniteData, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useContext, useEffect, useMemo, useState } from "react";
import { countsHolders } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import type { PeopleOrder } from "#web/components/blast-ui/blocks/coin/PeopleTable.tsx";
import { grouped, HolderGroups, type GroupedWallet } from "#web/components/blast-ui/blocks/coin/holder-groups.ts";
import { mayBeOwn, ownKeys, type MarketCapSupply } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { PeopleSort, PersonRow } from "#web/components/blast-ui/blocks/coin/people.ts";
import { inOrder } from "#web/components/blast-ui/blocks/coin/person-tags.ts";
import { VestedWallets } from "#web/components/blast-ui/blocks/coin/vested-wallets.ts";
import type { WalletConcept } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { TooManyFollowed } from "#web/components/launchpad/activity/following-lists.ts";
import { partOfAddress, useFoundWallets } from "#web/components/launchpad/activity/found-wallets.ts";
import { findsTrader, goesBy } from "#web/components/launchpad/activity/inspection.ts";
import { NAME_MS, useSure } from "#web/components/launchpad/activity/name-age.ts";
import { together, useLaunchNames, useNamesNow, useNamesThroughout } from "#web/components/launchpad/activity/trader-names.ts";
import { whoShows } from "#web/components/launchpad/activity/who-shows.ts";
import { useInspection } from "#web/components/launchpad/activity/trade-view.ts";
import { useMarketFigures } from "#web/components/launchpad/trade/orders/order-store.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { marketPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { retryOnce } from "#web/lib/query/client.ts";
import { pollInterval, spreadMs } from "#web/lib/query/polling.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HOLDER_SORTABLE, countedHolderRow, holdersPath, mappedHolderRow, padHolderRow, passes, padTraderRow, rankedTraderRow, readFollowedHolders, readFollowedTraders, readHolder, readHolders, readTraders, TRADER_SORTABLE, tradersPath, UNKNOWN_PERSON, type HolderFilter, type PeopleSorting, type TraderPeriod } from "./coin-people.ts";
import { currentAccountRows } from "./holder-pages.ts";
import { useSuiNames } from "./use-sui-names.ts";

export type PeopleCoin = Readonly<{
  coinType: string;
  /** The launch or sale whose people blast-infra keeps; null for a coin launched elsewhere. */
  launchId: string | null;
  symbol?: string; decimals?: number | null;
}>;

const PAGE = 50;
const NONE: ReadonlySet<PeopleSort> = new Set();

type Page<Row> = Readonly<{ rows: readonly Row[]; next: number | null; total: number | null; at: number }>;
type Counted = Page<never> & Readonly<{ counted: HomeHoldersPage }>;
type HolderPage = Page<PersonRow> & { counted?: undefined } | Counted;
type AnyPage = Readonly<{ rows: readonly PersonRow[]; at: number; counted?: HomeHoldersPage; ranked?: true }>;
/** The keys of the rows on screen; null while that is not known. */
type InView = ReadonlySet<string> | null;

/** Pages one refresh reads at most, and how long a list of several rests between two. A screen shows one or two; a search may show a row of many. */
const PAGES_AT_ONCE = 3, PAGE_MS = 60_000, REST_MS = 5_000;

/** Of a list read further down, the pages to read again: those on screen, the oldest first. The rest wait until they are scrolled to. */
function pagesDue<P extends AnyPage>(pages: readonly P[], visible: InView): readonly P[] {
  const shown = pages.filter(({ rows, counted }) => counted || rows.some(({ key }) => visible?.has(key)));
  return (shown.length ? shown : pages.slice(0, 1)).sort((a, b) => a.at - b.at).slice(0, PAGES_AT_ONCE);
}

/** The newest answer for the first page; of a longer list each page on screen once a minute, and soon after an older one is scrolled to. */
function peoplePoll(listening: boolean, visible: InView) {
  const poll = marketPoll(listening);
  return (query: Parameters<typeof poll>[0] & Readonly<{ state: Readonly<{ data?: Readonly<{ pages: readonly AnyPage[] }> }> }>) => {
    // A list without a row has none in view, and is the one that waits for its first.
    const pages = query.state.data?.pages ?? [], first = pages[0];
    if (visible?.size === 0 && (first?.rows.length || first?.counted?.holders.length)) return false;
    // The older ranking goes through every trade of the coin, and is read once a minute as it was.
    if (first?.ranked) return pollInterval(PAGE_MS, query);
    if (pages.length < 2) return poll(query);
    if (query.state.error) return pollInterval(PAGE_MS, query);
    const { at } = pagesDue(pages, visible)[0]!;
    return Math.max(1_000, Math.max(at + spreadMs(PAGE_MS, at), query.state.dataUpdatedAt + REST_MS) - Date.now());
  };
}

/** Reads one page of a list, or keeps it as it was where a refresh of the whole list comes to one that is not due. */
function readDue<P extends AnyPage, Param>({ client, queryKey, pageParam }: Readonly<{ client: QueryClient; queryKey: QueryKey; pageParam: unknown }>, visible: InView, offsetOf: (param: Param) => number, read: () => Promise<P>): Promise<P> | P {
  const held = client.getQueryData<InfiniteData<P, Param>>(queryKey);
  const at = held?.pageParams.findIndex(param => offsetOf(param) === offsetOf(pageParam as Param)) ?? -1, page = held?.pages[at];
  return page && held!.pages.length > 1 && !pagesDue(held!.pages, visible).includes(page) ? page : read();
}

/** Blast's own count, for a coin launched elsewhere, or while blast-infra cannot sort: largest first, 100 at most. */
async function countedPage(coinType: string, after: number, signal: AbortSignal): Promise<HolderPage> {
  const counted = await fetchCoinHolders(coinType, signal, { limit: PAGE, afterRank: after, averageBuy: true, holderWallet: true, buys: true });
  if (counted.coin_type !== coinType) throw new Error("Holders unavailable");
  const next = counted.next_rank && counted.next_rank > after ? counted.next_rank : null;
  return { rows: [], counted, next, total: null, at: Date.now() };
}

/** A row two pages both have, as the list moved between their reads, is shown once. */
function once(rows: readonly PersonRow[]): readonly PersonRow[] {
  const seen = new Set<string>();
  return rows.filter(({ key }) => !seen.has(key) && seen.add(key));
}

/** Whose list it is, at the end of its key: null for everybody's, else the viewer and how many wallets they follow. */
function useListViewer(following: boolean): string | null {
  const { sessionIdentity } = useSocialViewer(), followed = useInspection()?.audience.following.size ?? 0;
  return following ? `${sessionIdentity ?? ""}:${followed}` : null;
}

/** The last answer stays while another order or filter is on its way, but one viewer's own list never stands in for another's, nor one period's figures for another's. */
const keptFor = (viewer: string | null, period?: TraderPeriod) => <Data>(previous: Data | undefined, query?: Readonly<{ queryKey: readonly unknown[] }>) =>
  query?.queryKey.at(-1) === viewer && (!period || query.queryKey.at(-2) === period) ? previous : undefined;

export function useHolderRows(coin: PeopleCoin, sorting: PeopleSorting, filter: HolderFilter, supply: MarketCapSupply | null | undefined, visible: InView, following = false) {
  const { coinType, launchId, symbol, decimals } = coin;
  const listening = useLiveListening();
  const { getAccessToken } = useSocialViewer(), viewer = useListViewer(following);
  const read = useInfiniteQuery({
    queryKey: [...queryKeys.home.all, "coin-people", coinType, "holders", launchId, sorting, filter, viewer],
    initialPageParam: { offset: 0, counted: launchId === null },
    queryFn: context => readDue<HolderPage, { offset: number; counted: boolean }>(context, visible, param => param.offset, async () => {
      const { pageParam: { offset, counted }, signal } = context;
      if (launchId === null || counted) return countedPage(coinType, offset, signal);
      if (following) {
        const page = await readFollowedHolders(holdersPath(launchId, sorting, filter, offset, PAGE, { following }), signal, getAccessToken!);
        return { rows: page.holders.map((row, i) => padHolderRow(row, offset + i + 1, { symbol, decimals })), next: page.next_offset, total: page.total, at: Date.now() };
      }
      const page = await readHolders(holdersPath(launchId, sorting, filter, offset, PAGE), signal);
      if (!page) return countedPage(coinType, 0, signal);
      return { rows: page.holders.map((row, i) => padHolderRow(row, offset + i + 1, { symbol, decimals })), next: page.next_offset, total: page.total, at: Date.now() };
    }),
    getNextPageParam: (last) => last.next === null ? null : { offset: last.next, counted: last.counted !== undefined },
    // Whose wallet an account shows can change between visits: nothing of an earlier one is drawn first.
    staleTime: 0, gcTime: 0, retry: retryOnce, placeholderData: keptFor(viewer), refetchInterval: peoplePoll(listening, visible),
  }, useAppQueryClient());
  const pages = read.data?.pages;
  const counted = pages?.flatMap(page => page.counted ? [{ data: page.counted, dataUpdatedAt: page.at }] : []) ?? [];
  // A count that is not read again must not keep an old price.
  const now = useBoundaryClock(clock => {
    const ends = counted.flatMap(({ data }) => [data.price_as_of_ms ?? 0, data.as_of.timestamp_ms]).map(at => at + PORTFOLIO_PRICE_MAX_AGE_MS).filter(at => at > clock);
    return ends.length ? Math.min(...ends) : null;
  }, read.dataUpdatedAt);
  const rows = counted.length
    ? currentAccountRows(counted, now).map((row, i) => ({ ...countedHolderRow(row, i + 1, supply, { symbol, decimals: counted[0]!.data.decimals }), namedMs: Math.min(...counted.map(page => page.dataUpdatedAt)) }))
    : once(pages?.flatMap(page => page.rows) ?? []);
  return {
    ...listState(read), rows, total: pages?.at(-1)?.total ?? null,
    sortable: counted.length ? NONE : HOLDER_SORTABLE, whole: launchId !== null && !counted.length,
    // A coin that trades has holders, so an answer without any is a count that has not ended.
    counting: counted.length > 0 && !rows.length && countsHolders(coinType),
  };
}

export function useTraderRows(coin: PeopleCoin & Readonly<{ launchId: string }>, sorting: PeopleSorting, period: TraderPeriod, visible: InView, following = false) {
  const { coinType, launchId, symbol, decimals } = coin;
  const listening = useLiveListening();
  const { getAccessToken } = useSocialViewer(), viewer = useListViewer(following);
  const units = { symbol, decimals };
  const read = useInfiniteQuery({
    queryKey: [...queryKeys.home.all, "coin-people", coinType, "traders", launchId, sorting, period, viewer],
    initialPageParam: 0,
    queryFn: context => readDue<Page<PersonRow> & Readonly<{ ranked?: true }>, number>(context, visible, offset => offset, async () => {
      const { pageParam: offset, signal } = context;
      const path = tradersPath(launchId, sorting, period, offset, PAGE, undefined, { following });
      const page = following ? await readFollowedTraders(path, signal, getAccessToken!) : await readTraders(path, signal);
      if (page) return { rows: page.traders.map(row => padTraderRow(row, units)), next: page.next_offset, total: page.total, at: Date.now() };
      const { coin_type, insights } = await fetchCoinHolders(coinType, signal, { limit: 1, insights: true, allTraders: true });
      // Too many trades to rank, or no time to: that is not a coin without traders.
      if (coin_type !== coinType || !insights?.public_traders) throw new Error("Traders unavailable");
      return { rows: insights.public_traders.map((row, i) => ({ ...rankedTraderRow(row, i + 1), namedMs: Date.now() })), next: null, total: null, at: Date.now(), ranked: true };
    }),
    getNextPageParam: last => last.next,
    staleTime: 15_000, gcTime: 60_000, retry: retryOnce, placeholderData: keptFor(viewer, period), refetchInterval: peoplePoll(listening, visible),
  }, useAppQueryClient());
  const pages = read.data?.pages;
  const ranked = pages?.[0]?.ranked === true;
  return { ...listState(read), rows: once(pages?.flatMap(page => page.rows) ?? []), total: pages?.at(-1)?.total ?? null, sortable: ranked ? NONE : TRADER_SORTABLE, whole: !ranked };
}

function listState(read: Pick<ReturnType<typeof useInfiniteQuery>, "isPending" | "isError" | "error" | "isPlaceholderData" | "isFetchingNextPage" | "isFetchNextPageError" | "hasNextPage" | "isRefetching"> & Readonly<{ fetchNextPage: (options: { cancelRefetch: boolean }) => unknown; refetch: () => unknown }>) {
  const load = () => void read.fetchNextPage({ cancelRefetch: false });
  return {
    pending: read.isPending, failed: read.isError, reason: read.error instanceof TooManyFollowed ? read.error.message : null, changing: read.isPlaceholderData, loadingMore: read.isFetchingNextPage, moreFailed: read.isFetchNextPageError,
    more: read.hasNextPage && !read.isError && !read.isPlaceholderData ? load : undefined,
    retry: read.isFetchNextPageError ? load : () => void read.refetch(),
  };
}

/** How many of the viewer's wallets are looked for in a ranking. */
const OWN_WALLETS = 3;

/** The viewer's own place in the ranking, best wallet first. Null when none of theirs traded the coin in this period. */
export function useOwnTrader({ coinType, launchId, symbol, decimals }: PeopleCoin & Readonly<{ launchId: string }>, sorting: PeopleSorting, period: TraderPeriod, enabled: boolean): PersonRow | null {
  const wallets = useContext(SocialAccountContext)?.account?.wallets.slice(0, OWN_WALLETS) ?? [];
  const reads = useQueries({ queries: wallets.map(({ address }) => ({
    queryKey: [...queryKeys.home.all, "coin-people", coinType, "own", launchId, sorting, period, address],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const page = await readTraders(tradersPath(launchId, sorting, period, 0, 1, address), signal);
      return page?.wallet ? padTraderRow(page.wallet, { symbol, decimals }) : null;
    },
    enabled, staleTime: 15_000, gcTime: 60_000, retry: false, refetchInterval: (query: Parameters<typeof pollInterval>[1]) => enabled && pollInterval(60_000, query),
  })) }, useAppQueryClient());
  const placed = reads.flatMap(({ data }) => data && data.rank !== null ? [data] : []);
  return placed.sort((a, b) => a.rank! - b.rank!)[0] ?? null;
}

export type Who = "all" | "following" | "smart" | "sniper" | "linked";
/** Whom a list of people is narrowed to: some of them, or whoever was looked for. */
export type Narrowing = Readonly<{ who: Who; find: string }>;
export const EVERYBODY: Narrowing = { who: "all", find: "" };

/** Rows the first page may take by itself when most of the list is left out, and how many it stops at. */
const FILL = 25, FILL_BUDGET = 500;

type List = ReturnType<typeof listState> & Readonly<{ rows: readonly PersonRow[]; whole: boolean }>;

/** The wallets looked for, each with its own read, as often as the list's: they are found wherever they stand in it, where its own filter keeps them. */
function useNamed(kind: "holders" | "traders", { coinType, launchId, symbol, decimals }: PeopleCoin, sorting: PeopleSorting, period: TraderPeriod, wallets: readonly string[], filter: HolderFilter | undefined) {
  const units = { symbol, decimals }, poll = marketPoll(useLiveListening());
  const reads = useQueries({ queries: wallets.map(address => ({
    queryKey: [...queryKeys.home.all, "coin-people", coinType, "named", kind, launchId, address, ...(kind === "traders" ? [sorting, period] : [])],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (kind === "holders") {
        const holder = (await readHolder(launchId!, address, signal))?.wallet;
        return holder && holder.balance !== "0" ? { row: padHolderRow(holder, null, units), holder } : null;
      }
      const page = await readTraders(tradersPath(launchId!, sorting, period, 0, 1, address), signal);
      return page?.wallet && page.wallet.rank !== null ? { row: padTraderRow(page.wallet, units) } : null;
    },
    enabled: launchId !== null, staleTime: 15_000, gcTime: 60_000, retry: false, refetchInterval: poll,
  })) }, useAppQueryClient());
  return {
    rows: reads.flatMap(({ data }) => data && (!data.holder || !filter || passes(data.holder, filter)) ? [data.row] : []), pending: reads.some(read => read.isPending),
    failed: reads.some(read => read.isError), retry: () => reads.forEach(read => { if (read.isError) void read.refetch(); }),
  };
}

/** The name a wallet may stand under beside what it holds or made: only of somebody who shows that now. */
function nameIn({ nameOf }: Pick<ReturnType<typeof useNamesThroughout>, "nameOf">, wallet: string) {
  const { profile, figures } = whoShows(nameOf(wallet));
  return figures ? profile : null;
}

/**
 * A name finds only the wallets that may be shown holding something under it. The wallet's own page says so, by the rule
 * for a portfolio; the search itself knows everybody who trades in the open. The row tells what the wallet did in the coin
 * too, so it must have been theirs all along. An address or a `.sui` name names nobody here.
 */
function useShownByName({ wallets, byName }: ReturnType<typeof useFoundWallets>, find: string) {
  const { owns } = useOwnAmounts();
  const asked = byName ? wallets.filter(wallet => !owns(wallet)) : [];
  const reads = useQueries({ queries: asked.map(wallet => ({ ...walletPageQuery(wallet), refetchInterval: (query: Parameters<typeof pollInterval>[1]) => pollInterval(NAME_MS, query), refetchOnWindowFocus: false })) }, useAppQueryClient());
  const shown = new Set(reads.flatMap(({ data }) => data?.callsign ? [data.address] : []));
  const launch = useLaunchNames(asked);
  const named = (wallet: string) => shown.has(wallet) && goesBy(nameIn(launch, wallet)?.callsign, find);
  return {
    wallets: byName ? wallets.filter(wallet => owns(wallet) || named(wallet)) : wallets,
    ...together([launch, { pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError), retry: () => reads.forEach(read => { if (read.isError) void read.refetch(); }) }]),
  };
}

/** Of the rows a name's wallets have, those whose last trade is still under it, and the viewer's own: the name may have been taken back since it was looked up. */
function useStillNamed(rows: readonly PersonRow[], byName: boolean, find: string) {
  const { owns } = useOwnAmounts();
  const names = useNamesThroughout((byName ? rows : []).flatMap(({ wallet, actionMs }) => wallet && !owns(wallet) ? [{ wallet, lastMs: actionMs }] : []));
  return { ...names, rows: byName ? rows.filter(({ wallet }) => wallet && (owns(wallet) || goesBy(nameIn(names, wallet)?.callsign, find))) : rows };
}

/** While too few of a list's rows are picked, each page that lands asks for the next, up to a budget. `further` gives it another. */
function useFill({ more, loadingMore, moreFailed, rows }: List, on: boolean) {
  const [budget, setBudget] = useState(FILL_BUDGET);
  const fill = on && !!more && !loadingMore && !moreFailed && rows.length < budget;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (fill) more?.(); }, [fill, rows.length]);
  return { fill, further: more && (() => { setBudget(rows.length + FILL_BUDGET); more(); }) };
}

/** The server looks a name or a whole address up; anything else is found in the list itself. */
function looksUp(find: string, who: Who, { wallets, byName, pending, nobody, failed }: ReturnType<typeof useFoundWallets>): boolean {
  // `cafe` is somebody's name and may be part of an address, so the list is gone through as well.
  if (byName && partOfAddress(find)) return false;
  // The people followed are one short list, which is searched itself.
  return find !== "" && who !== "following" && (wallets.length > 0 || pending || nobody || failed);
}

const hasWallet = (wallets: ReadonlySet<string>, wallet: string | null) => wallet !== null && wallets.has(wallet);

/**
 * `list` narrowed to whom the viewer asked for. Names and whole addresses are looked up; Smart Money and part of an
 * address are picked out of the list, which reads on by itself until the first rows are full.
 */
export function useNarrowed<L extends List>(kind: "holders" | "traders", coin: PeopleCoin, list: L, narrowing: Narrowing, sorting: PeopleSorting, { period = "all", filter }: Readonly<{ period?: TraderPeriod; filter?: HolderFilter }> = {}): L {
  const audience = useInspection()?.audience;
  // A server that can only list everybody offers no choice, so one kept from before narrows nothing.
  const { who, find } = list.whole ? narrowing : EVERYBODY;
  const found = useFoundWallets(find);
  const shown = useShownByName(found, find);
  const named = useNamed(kind, coin, sorting, period, shown.wallets, filter);
  const still = useStillNamed(named.rows, found.byName, find);
  const looks = looksUp(find, who, found);
  // Snipers are the server's own answer. So are the people followed, but a list read before an unfollow still has them.
  const among = who === "smart" || who === "following" ? audience?.[who] : null, sought = new Set(found.byName ? still.rows.map(row => row.wallet!) : shown.wallets);
  // Whom of those followed a list may show is the server's to say, so a search only picks from its rows.
  const rows = once(looks ? still.rows : who === "following" ? list.rows : [...still.rows, ...list.rows]).filter(({ wallet }) => (!among || hasWallet(among, wallet)) && (looks || findsTrader(find, wallet) || hasWallet(sought, wallet)));
  const picks = !looks && (find !== "" || who === "smart");
  const { fill, further } = useFill(list, picks && rows.length < FILL);
  if (looks) return { ...list, rows, ...together([found, shown, named, still]), changing: false, loadingMore: false, moreFailed: false, more: undefined };
  if (!picks) return { ...list, rows };
  return { ...list, rows, more: further, pending: list.pending || (!rows.length && (fill || list.loadingMore)) };
}

/**
 * Who each row is, the same in every tab: name, face and tags. Only the rows in view are asked about, each by the rule
 * for what it tells (`namedFrom`). A name that the row came with stands as long as any other, and what the row tells goes
 * with it where that was all it said of who it is about: such a row has no wallet.
 */
export function usePeople(rows: readonly PersonRow[], visible: ReadonlySet<string> | null): readonly PersonRow[] {
  const viewer = useContext(SocialAccountContext);
  const audience = useInspection()?.audience;
  const vested = useContext(VestedWallets);
  const [now, launch, listed] = useMemo(() => {
    const asked = rows.filter(row => row.wallet && !row.profile && !row.service && visible?.has(row.key)), of = (from: PersonRow["namedFrom"]) => asked.flatMap(row => row.wallet && row.namedFrom === from ? [{ wallet: row.wallet, lastMs: row.actionMs, firstMs: row.firstMs }] : []);
    return [of(undefined).map(({ wallet }) => wallet), of("launch"), of("listed").map(({ wallet }) => wallet)];
  }, [rows, visible]);
  const today = useNamesNow(now), all = useNamesThroughout(launch);
  const suiNames = useSuiNames([...listed, ...now.filter(wallet => !nameIn(today, wallet) && (today.known(wallet) || today.failed)), ...launch.flatMap(({ wallet }) => all.settled(wallet) && !nameIn(all, wallet) ? [wallet] : [])]);
  const own = ownKeys(viewer), account = viewer?.account;
  const sure = useSure(rows.flatMap(row => row.profile && row.namedMs ? [row.namedMs] : []));
  return rows.map(row => {
    const { wallet, namedFrom } = row;
    const mine = row.key === account?.callsign || (wallet !== null && namedFrom !== "never" && account?.wallets.some(({ address }) => address === wallet));
    const profile = (sure(row.namedMs ?? 0) ? row.profile : null) ?? (wallet && (namedFrom === undefined ? nameIn(today, wallet) : namedFrom === "launch" && nameIn(all, wallet))) ?? (mine ? { callsign: account!.callsign, avatarUrl: account!.avatar_url } : null);
    const tags = new Set<WalletConcept>(row.tags);
    if (wallet && audience?.dev === wallet) tags.add("deployer");
    if (wallet && audience?.smart.has(wallet)) tags.add("smart-money");
    if (wallet && vested.has(wallet)) tags.add("vested");
    return { ...row, ...(row.profile && !profile && !wallet && UNKNOWN_PERSON), profile: profile || null, name: profile ? null : wallet && suiNames.get(wallet), tags: inOrder(tags), own: mayBeOwn(own, wallet ?? row.key) };
  });
}

/**
 * The holders with every likely owner's wallets on one row. `only`: nobody but them, whom the coin's wallet map knows
 * whether or not the list has come to them.
 */
export function useOwners(rows: readonly PersonRow[], visible: ReadonlySet<string> | null, { coinType, symbol, decimals }: PeopleCoin, only: boolean) {
  const { groups, supply } = useContext(HolderGroups);
  const cap = useMarketFigures(coinType)?.cap;
  const named = useMemo(() => {
    const loaded = new Map(rows.map(row => [row.wallet, row])), row = (wallet: GroupedWallet) => loaded.get(wallet.address) ?? mappedHolderRow(wallet, supply, cap, { symbol, decimals });
    const members = groups.filter(group => only || group.wallets.some(({ address }) => loaded.has(address))).flatMap(group => group.wallets.map(row));
    return only ? members : [...rows, ...members.filter(({ wallet }) => !loaded.has(wallet))];
  }, [rows, groups, supply, cap, symbol, decimals, only]);
  const people = usePeople(named, visible);
  const shown = only ? people : people.slice(0, rows.length);
  const behind = new Map(people.map(person => [person.wallet, person]));
  return { any: groups.length > 0, rows: grouped(shown, groups, ({ address }) => behind.get(address)!) };
}

export const orderOf = (sorting: PeopleSorting, can: ReadonlySet<PeopleSort>, set: (next: PeopleSorting) => void): PeopleOrder => ({
  ...sorting, can, change: by => set({ by, order: by === sorting.by && sorting.order === "desc" ? "asc" : "desc" }),
});
