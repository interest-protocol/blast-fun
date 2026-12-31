"use client";

import { keepPreviousData, useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { useContext, useEffect, useMemo } from "react";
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
import { useFoundWallets } from "#web/components/launchpad/activity/found-wallets.ts";
import { findsTrader } from "#web/components/launchpad/activity/inspection.ts";
import { useInspection } from "#web/components/launchpad/activity/trade-view.ts";
import { usePersonProfiles } from "#web/components/launchpad/activity/trader-profiles.ts";
import { useMarketFigures } from "#web/components/launchpad/trade/orders/order-store.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { marketPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { retryOnce } from "#web/lib/query/client.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HOLDER_SORTABLE, countedHolderRow, holdersPath, mappedHolderRow, padHolderRow, padTraderRow, rankedTraderRow, readFollowedHolders, readFollowedTraders, readHolder, readHolders, readTraders, TRADER_SORTABLE, tradersPath, type HolderFilter, type PeopleSorting, type TraderPeriod } from "./coin-people.ts";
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

/** The newest answer for the first page, slower once more of the list is loaded: every loaded page is read again, so none disagree. */
function peoplePoll(listening: boolean, seen: boolean) {
  const poll = marketPoll(listening);
  return (query: Parameters<typeof poll>[0] & Readonly<{ state: Readonly<{ data?: Readonly<{ pages: readonly Readonly<{ rows: readonly unknown[]; counted?: HomeHoldersPage }>[] }> }> }>) => {
    // A list without a row has none in view, and is the one that waits for its first.
    const first = query.state.data?.pages[0];
    if (!seen && (first?.rows.length || first?.counted?.holders.length)) return false;
    return (query.state.data?.pages.length ?? 1) > 1 ? pollInterval(60_000, query) : poll(query);
  };
}

type Page<Row> = Readonly<{ rows: readonly Row[]; next: number | null; total: number | null; at: number }>;
type Counted = Page<never> & Readonly<{ counted: HomeHoldersPage }>;
type HolderPage = Page<PersonRow> & { counted?: undefined } | Counted;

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

export function useHolderRows(coin: PeopleCoin, sorting: PeopleSorting, filter: HolderFilter, supply: MarketCapSupply | null | undefined, seen: boolean, following = false) {
  const { coinType, launchId, symbol, decimals } = coin;
  const listening = useLiveListening();
  const { getAccessToken, sessionIdentity } = useSocialViewer();
  const read = useInfiniteQuery({
    queryKey: [...queryKeys.home.all, "coin-people", coinType, "holders", launchId, sorting, filter, following && sessionIdentity],
    initialPageParam: { offset: 0, counted: launchId === null },
    queryFn: async ({ pageParam: { offset, counted }, signal }): Promise<HolderPage> => {
      if (launchId === null || counted) return countedPage(coinType, offset, signal);
      if (following) {
        const page = await readFollowedHolders(holdersPath(launchId, sorting, filter, offset, PAGE, { following }), signal, getAccessToken!);
        return { rows: page.holders.map((row, i) => padHolderRow(row, offset + i + 1, { symbol, decimals })), next: page.next_offset, total: page.total, at: Date.now() };
      }
      const page = await readHolders(holdersPath(launchId, sorting, filter, offset, PAGE), signal);
      if (!page) return countedPage(coinType, 0, signal);
      return { rows: page.holders.map((row, i) => padHolderRow(row, offset + i + 1, { symbol, decimals })), next: page.next_offset, total: page.total, at: Date.now() };
    },
    getNextPageParam: (last) => last.next === null ? null : { offset: last.next, counted: last.counted !== undefined },
    // Whose wallet an account shows can change between visits: nothing of an earlier one is drawn first.
    staleTime: 0, gcTime: 0, retry: retryOnce, placeholderData: keepPreviousData, refetchInterval: peoplePoll(listening, seen),
  }, useAppQueryClient());
  const pages = read.data?.pages;
  const counted = pages?.flatMap(page => page.counted ? [{ data: page.counted, dataUpdatedAt: page.at }] : []) ?? [];
  // A count that is not read again must not keep an old price.
  const now = useBoundaryClock(clock => {
    const ends = counted.flatMap(({ data }) => [data.price_as_of_ms ?? 0, data.as_of.timestamp_ms]).map(at => at + PORTFOLIO_PRICE_MAX_AGE_MS).filter(at => at > clock);
    return ends.length ? Math.min(...ends) : null;
  }, read.dataUpdatedAt);
  const rows = counted.length
    ? currentAccountRows(counted, now).map((row, i) => countedHolderRow(row, i + 1, supply, { symbol, decimals: counted[0]!.data.decimals }))
    : once(pages?.flatMap(page => page.rows) ?? []);
  return {
    ...listState(read), rows, total: pages?.at(-1)?.total ?? null,
    sortable: counted.length ? NONE : HOLDER_SORTABLE, whole: launchId !== null && !counted.length,
    // A coin that trades has holders, so an answer without any is a count that has not ended.
    counting: counted.length > 0 && !rows.length && countsHolders(coinType),
  };
}

export function useTraderRows(coin: PeopleCoin & Readonly<{ launchId: string }>, sorting: PeopleSorting, period: TraderPeriod, seen: boolean, following = false) {
  const { coinType, launchId, symbol, decimals } = coin;
  const listening = useLiveListening();
  const { getAccessToken, sessionIdentity } = useSocialViewer();
  const units = { symbol, decimals };
  const read = useInfiniteQuery({
    queryKey: [...queryKeys.home.all, "coin-people", coinType, "traders", launchId, sorting, period, following && sessionIdentity],
    initialPageParam: 0,
    queryFn: async ({ pageParam: offset, signal }): Promise<Page<PersonRow> & Readonly<{ ranked?: true }>> => {
      const path = tradersPath(launchId, sorting, period, offset, PAGE, undefined, { following });
      const page = following ? await readFollowedTraders(path, signal, getAccessToken!) : await readTraders(path, signal);
      if (page) return { rows: page.traders.map(row => padTraderRow(row, units)), next: page.next_offset, total: page.total, at: Date.now() };
      const { coin_type, insights } = await fetchCoinHolders(coinType, signal, { limit: 1, insights: true, allTraders: true });
      if (coin_type !== coinType || !insights?.public_traders) throw new Error("Traders unavailable");
      return { rows: insights.public_traders.map((row, i) => rankedTraderRow(row, i + 1)), next: null, total: null, at: Date.now(), ranked: true };
    },
    getNextPageParam: last => last.next,
    staleTime: 15_000, gcTime: 60_000, retry: retryOnce, placeholderData: keepPreviousData, refetchInterval: peoplePoll(listening, seen),
  }, useAppQueryClient());
  const pages = read.data?.pages;
  const ranked = pages?.[0]?.ranked === true;
  return { ...listState(read), rows: once(pages?.flatMap(page => page.rows) ?? []), total: pages?.at(-1)?.total ?? null, sortable: ranked ? NONE : TRADER_SORTABLE, whole: !ranked };
}

function listState(read: Pick<ReturnType<typeof useInfiniteQuery>, "isPending" | "isError" | "isPlaceholderData" | "isFetchingNextPage" | "isFetchNextPageError" | "hasNextPage" | "isRefetching"> & Readonly<{ fetchNextPage: (options: { cancelRefetch: boolean }) => unknown; refetch: () => unknown }>) {
  const load = () => void read.fetchNextPage({ cancelRefetch: false });
  return {
    pending: read.isPending, failed: read.isError, changing: read.isPlaceholderData, loadingMore: read.isFetchingNextPage, moreFailed: read.isFetchNextPageError,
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

/** The wallets looked for, each with its own read: they are found wherever they stand in the list. */
function useNamed(kind: "holders" | "traders", { coinType, launchId, symbol, decimals }: PeopleCoin, sorting: PeopleSorting, period: TraderPeriod, wallets: readonly string[]) {
  const units = { symbol, decimals };
  const reads = useQueries({ queries: wallets.map(address => ({
    queryKey: [...queryKeys.home.all, "coin-people", coinType, "named", kind, launchId, address, ...(kind === "traders" ? [sorting, period] : [])],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (kind === "holders") {
        const holder = (await readHolder(launchId!, address, signal))?.wallet;
        return holder && holder.balance !== "0" ? padHolderRow(holder, null, units) : null;
      }
      const page = await readTraders(tradersPath(launchId!, sorting, period, 0, 1, address), signal);
      return page?.wallet && page.wallet.rank !== null ? padTraderRow(page.wallet, units) : null;
    },
    enabled: launchId !== null, staleTime: 15_000, gcTime: 60_000, retry: false, refetchOnWindowFocus: false,
  })) }, useAppQueryClient());
  return {
    rows: reads.flatMap(({ data }) => data ? [data] : []), pending: reads.some(read => read.isPending),
    failed: reads.some(read => read.isError), retry: () => reads.forEach(read => { if (read.isError) void read.refetch(); }),
  };
}

/** While too few of a list's rows are picked, each page that lands asks for the next. */
function useFill({ more, loadingMore, moreFailed, rows }: List, on: boolean): boolean {
  const fill = on && !!more && !loadingMore && !moreFailed && rows.length < FILL_BUDGET;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (fill) more?.(); }, [fill, rows.length]);
  return fill;
}

/** The server looks a name or a whole address up; anything else is found in the list itself. */
const looksUp = (find: string, { wallets, pending, nobody, failed }: ReturnType<typeof useFoundWallets>) =>
  find !== "" && (wallets.length > 0 || pending || nobody || failed);

/**
 * `list` narrowed to whom the viewer asked for. Names and whole addresses are looked up; Smart Money and part of an
 * address are picked out of the list, which reads on by itself until the first rows are full.
 */
export function useNarrowed<L extends List>(kind: "holders" | "traders", coin: PeopleCoin, list: L, { who, find }: Narrowing, sorting: PeopleSorting, period: TraderPeriod = "all"): L {
  const smart = useInspection()?.audience.smart;
  const found = useFoundWallets(list.whole ? find : "");
  const named = useNamed(kind, coin, sorting, period, found.wallets);
  const looks = looksUp(find, found);
  // The people followed and the snipers are the server's own answer.
  const among = who === "smart" ? smart : null;
  const rows = (looks ? named.rows : list.rows).filter(({ wallet }) => (!among || (!!wallet && among.has(wallet))) && (looks || findsTrader(find, wallet)));
  const picks = !looks && (find !== "" || who === "smart");
  const fill = useFill(list, picks && rows.length < FILL);
  if (looks) return {
    ...list, rows, pending: found.pending || named.pending, failed: found.failed || named.failed, changing: false, loadingMore: false, moreFailed: false, more: undefined,
    retry: found.failed ? found.retry : named.retry,
  };
  return picks && !rows.length && (fill || list.loadingMore) ? { ...list, rows, pending: true } : { ...list, rows };
}

/** Who each row is, the same in every tab: name, face and tags. Only the rows in view are asked about. */
export function usePeople(rows: readonly PersonRow[], visible: ReadonlySet<string> | null): readonly PersonRow[] {
  const viewer = useContext(SocialAccountContext);
  const audience = useInspection()?.audience;
  const vested = useContext(VestedWallets);
  const asked = useMemo(() => rows.flatMap(row => row.wallet && !row.profile && !row.service && visible?.has(row.key) ? [row.wallet] : []), [rows, visible]);
  const profiles = usePersonProfiles(asked);
  const nameless = asked.filter(wallet => !profiles.has(wallet));
  const suiNames = useSuiNames(nameless);
  const own = ownKeys(viewer), account = viewer?.account;
  return rows.map(row => {
    const { wallet } = row;
    const mine = wallet !== null && account?.wallets.some(({ address }) => address === wallet);
    const profile = row.profile ?? (wallet && profiles.get(wallet)) ?? (mine ? { callsign: account!.callsign, avatarUrl: account!.avatar_url } : null);
    const tags = new Set<WalletConcept>(row.tags);
    if (wallet && audience?.dev === wallet) tags.add("deployer");
    if (wallet && audience?.smart.has(wallet)) tags.add("smart-money");
    if (wallet && vested.has(wallet)) tags.add("vested");
    return { ...row, profile: profile || null, name: profile ? null : wallet && suiNames.get(wallet), tags: inOrder(tags), own: mayBeOwn(own, wallet ?? row.key) };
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
