"use client";

import { HOME_HOLDERS_MAX, type HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { SOCIAL_LIMITS } from "@blast/core/modules/launchpad-social/limits.ts";
import { countsHolders } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useContext, useMemo, useState } from "react";
import { resolveDefaultSuiName } from "#web/lib/sui-address-input.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { useQueries, useQuery, type Query } from "@tanstack/react-query";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { holderKey, currentAccountRows, launcherPage } from "./holder-pages.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { marketPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { HolderResults } from "#web/components/blast-ui/blocks/coin/HolderResults.tsx";
import { leaderboard } from "#web/components/blast-ui/blocks/leaderboard/feed.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { readActivityPage } from "#web/components/launchpad/activity/activity-client.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { holderTags, holderTheses, ownKeys, withOwnNames } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { readLaunchTheses } from "#web/components/launchpad/theses/theses-client.ts";
import { coinPanel } from "./coin-panel.tsx";
import { useWalletHolders, useWalletHolding, useWalletReadFresh, walletListChanged, walletPositions, type WalletSource } from "./wallet-holders.ts";

const BATCH = 50;
type Page = number | "top";

function nextPage(page: Awaited<ReturnType<typeof fetchCoinHolders>> | undefined, current: Page): Page | null {
  if (!page || current === "top") return null;
  // During a rolling deploy the previous API omits next_rank. It can still serve the top 100.
  if (current === 0 && page.next_rank === undefined && page.holders.length === BATCH) return "top";
  return page.next_rank && page.next_rank > current ? page.next_rank : null;
}

// A full legacy page establishes only the top N, even if a refresh or wider read fails.
function accountCount(size: number | undefined, wide: boolean) {
  if (size === undefined) return undefined;
  return size === (wide ? HOME_HOLDERS_MAX : BATCH) ? undefined : String(size);
}

function singleAccountPage<T>(pages: readonly { data?: T; isError: boolean }[]) {
  return pages.length === 1 && !pages[0]?.isError ? pages[0]?.data : undefined;
}

function useAccounts(coinType: string, visible: ReadonlySet<string> | null, listening: boolean, visit: number, accounts: boolean) {
  const client = useAppQueryClient();
  const [ranks, setRanks] = useState<Page[]>([0]);
  const top = ranks.at(-1) === "top";
  const pages = useQueries({ queries: ranks.map(rank => ({
    enabled: !top || rank === "top",
    queryKey: [...queryKeys.home.all, "coin-holders", coinType, BATCH, "avg_buy", "holder_wallet", "buys", rank, visit],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const range = rank === "top" ? { limit: HOME_HOLDERS_MAX } : { limit: BATCH, afterRank: rank };
      const page = await fetchCoinHolders(coinType, signal, { ...range, averageBuy: true, holderWallet: true, buys: true });
      if (page.coin_type !== coinType) throw new Error("Holders unavailable");
      return page;
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: (query: Query<Awaited<ReturnType<typeof fetchCoinHolders>>>) => {
      // This read also prices native wallets, whose addresses need not match any grouped profile.
      if (!accounts && query.state.data?.next_rank === undefined) return marketPoll(listening)(query);
      const rows = query.state.data?.holders;
      if (visible && rows?.length && !rows.some(row => visible.has(holderKey(row)))) return false;
      return marketPoll(listening)(query);
    },
  })) }, client);
  const last = pages.at(-1)!;
  // The wider snapshot supersedes the first page, including its wallet permissions.
  const active = top && (last.data || !pages[0]?.data) ? [last] : pages;
  const first = active[0]!;
  const next = nextPage(last.data, ranks.at(-1)!);
  const legacy = !!first.data && first.data.next_rank === undefined;
  const failed = active.find(page => page.isError);
  // A page outside the viewport stops polling. Expire its quote independently.
  const now = useBoundaryClock(clock => {
    const times = active.flatMap(({ data }) => data ? [data.price_as_of_ms, data.as_of.timestamp_ms] : []);
    const expiries = times.map(time => (time ?? 0) + PORTFOLIO_PRICE_MAX_AGE_MS);
    const next = expiries.filter(at => at > clock);
    return next.length ? Math.min(...next) : null;
  }, Math.max(...active.map(page => page.dataUpdatedAt)));
  return {
    data: first.data && { ...first.data, holders: currentAccountRows(active, now) },
    legacy,
    pages: active,
    accountPage: singleAccountPage(active),
    accountCount: accountCount(first.data?.holders.length, top && !!last.data),
    isPending: first.isPending, isError: !!failed,
    retry: failed && (() => void failed.refetch()),
    rankLimit: top && last.data?.holders.length === HOME_HOLDERS_MAX ? HOME_HOLDERS_MAX : undefined,
    loadingMore: ranks.length > 1 && last.isPending,
    moreFailed: ranks.length > 1 && failed === last && !last.data,
    more: next !== null && !failed ? () => setRanks(previous => previous.includes(next) ? previous : [...previous, next]) : undefined,
  };
}

function useHolderNames(holders: readonly HomeHolderPosition[], visible: ReadonlySet<string> | null, failed: boolean) {
  const client = useAppQueryClient();
  // Resolve only the wallets in view, sharing the wallet switcher's cache.
  const wallets = holders.flatMap(row => {
    const address = row.actor.type === "address" ? row.actor.address : !failed && row.holder_wallet;
    return address && visible?.has(holderKey(row)) ? [address] : [];
  });
  const names = useQueries({ queries: wallets.map(address => ({
    queryKey: queryKeys.suiName(address),
    queryFn: () => resolveDefaultSuiName(address),
    staleTime: 300_000,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
    retry: false,
  })) }, client);
  const suiNames = new Map<string, string>();
  wallets.forEach((wallet, i) => {
    const name = names[i]?.data;
    if (name) suiNames.set(wallet, name);
  });
  return suiNames;
}

function walletPaging(snapshot: ReturnType<typeof useWalletHolders>, holders: readonly HomeHolderPosition[]) {
  const native = snapshot.data?.pages;
  const changed = walletListChanged(native ?? [], holders);
  const last = native?.at(-1);
  const spans = last?.nextCursor === null && native?.[0]?.checkpoint !== last.checkpoint;
  const load = () => void snapshot.fetchNextPage({ cancelRefetch: false });
  return {
    isPending: snapshot.isPending, isError: snapshot.isError,
    retry: snapshot.isFetchNextPageError ? load : () => void snapshot.refetch(),
    spans, changed, loadingMore: snapshot.isFetchingNextPage || (changed && snapshot.isRefetching), moreFailed: snapshot.isFetchNextPageError,
    refreshing: snapshot.isRefetching, more: snapshot.hasNextPage && !snapshot.isError ? load : undefined,
  };
}

// The public feed has no wallet filter. Bound each visible refresh to the account ranking
// window and follow the launch cursor in order, never one remote lookup per holder.
async function recentTheses(launchId: string, signal: AbortSignal) {
  const posts = [];
  let cursor: string | null = null;
  const limit = SOCIAL_LIMITS.thesisPage.max;
  for (let offset = 0; offset < HOME_HOLDERS_MAX; offset += limit) {
    const page = await readLaunchTheses(launchId, cursor, { signal, limit });
    posts.push(...page.items);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return posts;
}

function useHolderTheses(launchId: string | undefined, visible: boolean) {
  const query = useQuery({
    queryKey: queryKeys.home.holderTheses(launchId),
    enabled: !!launchId && visible,
    queryFn: ({ signal }) => recentTheses(launchId!, signal),
    select: holderTheses, gcTime: 0, retry: false, staleTime: 90_000,
    refetchOnWindowFocus: "always",
    refetchInterval: query => visible ? pollInterval(60_000, query) : false,
  }, useAppQueryClient());
  return query.isError || query.isStale ? undefined : query.data;
}

/** What the activity relay accepted, kept between this list's minute reads. */
const activityRelay = { retryAt: 0, facts: 0 };

async function classifiedTrades(source: WalletSource, firstRead: boolean) {
  // Only share a recent first activity read. Holders can open long after the chart.
  const seed = firstRead && await source.initialActivity;
  const valid = seed && seed.kind === "rows" && !seed.lagging && seed.provenance.timestampMs != null
    && Math.abs(Date.now() - seed.provenance.timestampMs) < 30_000;
  const page = valid ? seed : await readActivityPage(source.launchId, null, browserMarketDependencies(source.expected), activityRelay);
  if (page.kind !== "rows" || page.lagging) return null;
  const now = Date.now();
  const rows = page.rows.filter(row => row.timestampMs > 0 && row.timestampMs <= now);
  return { rows, asOfMs: page.provenance.timestampMs };
}

/** The leaderboard read's rule on a server that does not stamp one (`smart-money.ts`: net > 0, top 50 by net). */
const LEADERBOARD_READ_BEFORE_RULE: SmartMoneyRule = { basis: "net", cutoff: 50 };

function useHolderTags(source: WalletSource | null | undefined, visible: boolean) {
  const client = useAppQueryClient();
  const scores = useQuery({
    queryKey: [...queryKeys.public, "holder-smart-money"],
    enabled: visible,
    queryFn: async ({ signal }) => {
      const page = await leaderboard(signal);
      // A server from before `smartRule` serves this read's own rule: its top 50 by net, in profit.
      return { asOfMs: page.asOfMs, smartRule: page.smartRule ?? LEADERBOARD_READ_BEFORE_RULE, wallets: page.wallets.filter(row => row.smart && row.wallet) };
    },
    retry: false, gcTime: 0, staleTime: 90_000, refetchInterval: query => pollInterval(60_000, query),
  }, client);
  const trades = useQuery({
    queryKey: [...queryKeys.public, "holder-trades", source?.launchId, source?.expected?.deployment],
    enabled: visible && !!source,
    queryFn: ({ queryKey }) => source ? classifiedTrades(source, !client.getQueryData(queryKey)) : null,
    retry: false, gcTime: 0, staleTime: 90_000, refetchInterval: query => pollInterval(60_000, query),
  }, client);
  const freshScores = useWalletReadFresh(scores.data?.asOfMs);
  const freshTrades = useWalletReadFresh(trades.data?.asOfMs);
  const wallets = freshScores && !scores.isError ? scores.data?.wallets : undefined;
  const rows = freshTrades && !trades.isError ? trades.data?.rows : undefined;
  const tags = useMemo(() => holderTags(wallets, rows), [wallets, rows]);
  return { tags, smartRule: wallets ? scores.data?.smartRule : undefined };
}

function usePositions(
  source: WalletSource | null | undefined, showWallets: boolean,
  ranking: ReturnType<typeof useAccounts>, snapshot: ReturnType<typeof useWalletHolders>,
) {
  const fresh = useWalletReadFresh(showWallets ? ranking.data?.price_as_of_ms : null);
  const current = useWalletReadFresh(ranking.accountPage?.as_of.timestamp_ms);
  const accounts = current && !snapshot.isError ? ranking.accountPage : undefined;
  if (!source || !showWallets || !snapshot.data) return ranking.data?.holders ?? [];
  return walletPositions(snapshot.data.pages, ranking.data, source, fresh, accounts);
}

export const CoinHoldersTape = coinPanel(HolderResults, function useHolders(coinType, options?: WalletSource | { symbol: string } | null) {
  const source = options && "launchId" in options ? options : null;
  // Opening the account view must obtain current sharing permissions before rendering any row.
  const [{ accounts, visit }, select] = useState({ accounts: false, visit: 0 });
  const setAccounts = (next: boolean) => select(previous => ({ accounts: next, visit: previous.visit + Number(next) }));
  const [visible, observe] = useRowsInView(true);
  const listening = useLiveListening();
  const ranking = useAccounts(coinType, visible, listening, visit, accounts);
  const legacy = ranking.legacy || (visit > 0 && !ranking.data) ? source : null;
  const showWallets = !!legacy && !accounts;
  const snapshot = useWalletHolders(source ?? null, coinType, showWallets, listening);
  const native = snapshot.data?.pages;
  const holders = usePositions(legacy, showWallets, ranking, snapshot);
  const supply = useContext(ChartMarketCapSupply);
  // The page's shared account only: never a second `me` read of this panel's own.
  const viewer = useContext(SocialAccountContext);
  const suiNames = withOwnNames(useHolderNames(holders, visible, ranking.isError), viewer?.account);
  const mode = legacy ? {
    accounts, setAccounts, count: native?.at(-1)?.holderCount.toLocaleString("en-US"),
    accountCount: ranking.accountCount,
  } : undefined;
  const inView = !!visible?.size;
  const theses = useHolderTheses(source?.launchId, inView);
  const { tags, smartRule } = useHolderTags(source, inView);
  const pageWith = (address?: string) => launcherPage(ranking.pages, ranking.data?.holders ?? [], address);
  const failed = snapshot.isError || ranking.isError;
  const dev = useWalletHolding(source, "dev", coinType, inView, snapshot, pageWith(source?.dev?.address), failed);
  const launcher = useWalletHolding(source, "launcher", coinType, inView, snapshot, pageWith(source?.launcher?.address), failed);
  const common = { symbol: options?.symbol, dev, launcher, tags, smartRule, mode, supply, suiNames, own: ownKeys(viewer), observe, theses };
  if (!showWallets) {
    // A coin that trades has holders, so an answer without any is a count that has not ended.
    const counting = ranking.pages[0]?.data?.holders.length === 0 && countsHolders(coinType);
    return { ...common, ...ranking, counting };
  }
  const page = native?.at(-1);
  const data = page && { holders, as_of: page.as_of, decimals: ranking.data?.decimals ?? legacy.decimals };
  return { ...common, ...walletPaging(snapshot, holders), data };
});
