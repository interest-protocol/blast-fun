import { marketStaleTime, readMarketList, type MarketPage } from "./market-batch.ts";
import { infiniteQueryOptions, keepPreviousData, QueryObserver, queryOptions, replaceEqualDeep, type InfiniteData, type QueryClient } from "@tanstack/react-query";

import { PUBLIC_STALE_MS, QueryTransientError, VIEWER_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { readOnReturn } from "#web/lib/query/polling.ts";
import {
  HOME_DEFAULT_WINDOW,
  HOME_LAUNCHER_PARAM,
  HOME_TOP25_PARAM,
  HOME_TRADERS_DEFAULT_QUERY,
  type HomeTradersQuery,
  SOCIAL_HOME_FOLLOWING_PATH,
  socialHomeActivityPath,
  socialHomeCoinsPath,
  socialHomeDiscussionPath,
  socialHomePath,
  socialHomeTradersPath,
  withHomeDiscoverDetails,
  withHomeMarketDetails,
  withHomeRowDetails,
  type HomeCoinsByIds,
  type HomeCoinsPage,
  type HomeDiscussionPage,
  type HomeFollowingRequest,
  type HomeFollowingResponse,
  type HomeQuery,
  type HomeThreadPage,
  type HomeTradersPage,
  type HomeV1Window,
} from "@blast/core/web/contracts/home.ts";

import { HOME_MAX_HOLDERS } from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsPageReadSchema, homeCoinsByIdsReadSchema, homeThreadPageReadSchema, homeTradersPageReadSchema, homeFollowingReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { WEEK_TRADERS_PATH, weekTradersSchema, type WeekTraders } from "@blast/core/modules/social/contracts/week-traders.ts";
import { homeDiscussionPageSchema } from "@blast/core/web/contracts/home-schemas.ts";

import { keepSaleProgress, keepTraderStats, marketReadPolicy, readMarketWithCooldown, retainMarketValues } from "./market-refresh";
import { publicJson, publicJsonResponse, publicReadSignal } from "../public-json.ts";
import { callSocialApi, type SocialResponseBody, type SocialApiOptions } from "../social-api.ts";
import type { AccessTokenSource } from "../social-fetch";
import { cleanTrending } from "#web/lib/clean-coins.ts";

/**
 * Home's browser reads as TanStack Query options (OA-38): the public ones
 * without credentials (CDN-cached, the same for everyone), the Following
 * ones through `callSocialApi` (OA-16) under the viewer's scope. A refusal
 * throws `QueryRefusal` (never retried); a network failure or an unreadable
 * body `QueryTransientError` (retried with backoff).
 */
export function readHomeJson<Body>(path: string, what: string, contract: SocialResponseBody<Body>, signal?: AbortSignal): Promise<Body> {
  return publicJson(path, what, contract, homeReadOptions(what, signal));
}

function homeReadOptions(what: string, signal?: AbortSignal) {
  return {
    signal: publicReadSignal(signal),
    networkError: () => new QueryTransientError(`${what} did not answer. Check your connection and try again.`),
  };
}

/** How long a shared answer can go around before the server reads it again: fresh for 10 s, and 20 s more while it is read. */
const SHARED_AT_MOST_MS = 30_000;

/** How old an answer was as it left: by the server's two clocks, plus the time a cache says it held it. Never less than it really was. */
function ageOf(headers: Headers, clockMs: number): number {
  const sentMs = Date.parse(headers.get("date") ?? "");
  return Number.isNaN(sentMs) ? SHARED_AT_MOST_MS : Math.max(0, sentMs - clockMs) + (Number(headers.get("age")) || 0) * 1_000;
}

/**
 * A shared read with the time the server said it (`saidAtMs`), on this device's clock. For what an account can take back,
 * such as a name: an answer can be half a minute old as it lands, and a device can sleep while one is on its way.
 */
export async function readHomeSaid<Body extends Readonly<{ clock_ms: number }>>(path: string, what: string, contract: SocialResponseBody<Body>, signal?: AbortSignal): Promise<Body & Readonly<{ saidAtMs: number }>> {
  const askedAtMs = Date.now();
  const { data, headers } = await publicJsonResponse(path, what, contract, homeReadOptions(what, signal));
  return { ...data, saidAtMs: askedAtMs - ageOf(headers, data.clock_ms) };
}

export function fetchHomePage(query: HomeQuery, cursor: string | null, signal?: AbortSignal, marketDetails = false): Promise<HomeCoinsPage> {
  const path = socialHomePath({ ...query, cursor });
  return readHomeJson<HomeCoinsPage>(marketDetails ? withHomeDiscoverDetails(path) : path, "The coins", homeCoinsPageReadSchema, signal);
}

/** The server works the week's profits out every quarter of an hour. */
const WEEK_TRADERS_MS = 15 * 60_000;

/** Who made the most in the last seven days, of who shares it: one answer for everybody. */
export const weekTradersQuery = () => queryOptions({
  queryKey: queryKeys.home.weekTraders,
  queryFn: ({ signal }) => readHomeJson<WeekTraders>(WEEK_TRADERS_PATH, "The traders", weekTradersSchema, signal),
  staleTime: WEEK_TRADERS_MS,
  refetchInterval: WEEK_TRADERS_MS,
});

/** How long the test-sale lookup may take before the rows waiting on it show unfiltered. */
const SALE_LOOKUP_MS = 3_000;

/**
 * The by-ids read the test-sale lookup uses (lib/test-launches.ts): one holder
 * per coin, the lightest answer. Readers share it while it is in flight, so it
 * ends only on `SALE_LOOKUP_MS`, never on one reader leaving.
 */
export async function readSaleCoins(ids: readonly string[]) {
  return (await fetchHomeCoins(ids, HOME_DEFAULT_WINDOW, AbortSignal.timeout(SALE_LOOKUP_MS), 1)).coins;
}

/**
 * How much of a Trending row the by-ids read should answer with.
 *
 * `"market"` is the rolling market figures: the mobile market, DEX volume, the rolling change and the
 * curve. `"row"` is everything a Trending row shows -- swap counts with their sides, the day's hour,
 * the live metrics (the pool's liquidity) and the trader stats (Net, Top 10 and Dev) -- and strictly
 * contains `"market"`, which is why this is one level rather than two flags that could disagree.
 *
 * Each level is its own entry in the query cache and its own key in the server's, so a screen that
 * asks for less is never served a trimmed row, and a screen that asks for more does not make every
 * other screen pay for it.
 */
export type HomeRowDetail = "market" | "row";

export function fetchHomeCoins(presaleIds: readonly string[], window: HomeV1Window, signal?: AbortSignal, holderLimit?: number, detail?: HomeRowDetail): Promise<HomeCoinsByIds> {
  const path = socialHomeCoinsPath(presaleIds, window, holderLimit);
  // Only the coin pages read one coin at "row", and their Checks card shows Top 25 and the launcher too.
  const asked = detail === "row" ? `${withHomeRowDetails(path)}&${HOME_TOP25_PARAM}=1&${HOME_LAUNCHER_PARAM}=1${presaleIds.length === 1 ? "&recorded_high=1" : ""}` : detail === "market" ? withHomeMarketDetails(path) : path;
  return readHomeJson<HomeCoinsByIds>(asked, "Your followed coins", homeCoinsByIdsReadSchema, signal);
}

export function fetchHomeTraders(window: HomeV1Window, signal?: AbortSignal, query: HomeTradersQuery = HOME_TRADERS_DEFAULT_QUERY): Promise<HomeTradersPage> {
  return readHomeJson<HomeTradersPage>(socialHomeTradersPath(window, query) + "&markets=live", "The traders", homeTradersPageReadSchema, signal);
}

/** One coin's thread by its key (`homeCoinKey`): a presale id or a curve coin's type. */
export function fetchHomeThread(coinKey: string, window: HomeV1Window, cursor: string | null, signal?: AbortSignal, options?: Readonly<{ at?: number; exactTradeUsd?: boolean; minTradeUsd?: number }>): Promise<HomeThreadPage> {
  return readHomeJson<HomeThreadPage>(socialHomeActivityPath(coinKey, window, cursor, options?.at, options?.exactTradeUsd, options?.minTradeUsd), "The activity", homeThreadPageReadSchema, signal);
}

export function fetchHomeDiscussion(presaleId: string, cursor: string | null, signal?: AbortSignal): Promise<HomeDiscussionPage> {
  return readHomeJson<HomeDiscussionPage>(socialHomeDiscussionPath(presaleId, cursor), "The discussion", homeDiscussionPageSchema, signal);
}

/** One Following read with the viewer's credentials; the result as `callSocialApi` answers it. */
export function fetchHomeFollowing(options: SocialApiOptions, body: HomeFollowingRequest, marketDetails = false) {
  const path = marketDetails ? withHomeMarketDetails(SOCIAL_HOME_FOLLOWING_PATH) : SOCIAL_HOME_FOLLOWING_PATH;
  return callSocialApi<HomeFollowingResponse>(options, path, { method: "POST", body }, homeFollowingReadSchema);
}

/* ---------------- Query options ---------------- */

/**
 * One Discover page, keyed by the query string (the page and the rows per
 * page included). Nothing refetches it behind the reader (`staleTime:
 * "static"`): Home refreshes on its own gate. While the next page loads the
 * previous one stays on screen (`keepPreviousData`), so nothing jumps.
 */
export function discoverQuery(query: HomeQuery, marketDetails = false, pendingSeed?: Promise<HomeCoinsPage | null>) {
  const path = socialHomePath(query);
  const key = marketDetails ? withHomeDiscoverDetails(path) : path;
  return queryOptions({
    queryKey: queryKeys.home.discover(key),
    queryFn: async ({ signal, client, queryKey }): Promise<HomeCoinsPage> => {
      // Adopt the first server read while the other stages can paint independently.
      const seed = pendingSeed && client.getQueryData(queryKey) === undefined ? await pendingSeed : null;
      if (seed) return seed;
      const entry = client.getQueryCache().find({ queryKey, exact: true });
      return readMarketWithCooldown(entry, async () => cleanTrending(await fetchHomePage(query, null, signal, marketDetails)));
    },
    placeholderData: keepPreviousData,
    staleTime: "static",
    ...marketReadPolicy,
    structuralSharing: (old, next) => retainMarketValues(old, keepTraderStats(old, next as HomeCoinsPage)),
  });
}

/** The Watchlist's items by their saved ids (at most 50 per read; the page chunks). */
export function coinsByIdsQuery(presaleIds: readonly string[], window: HomeV1Window, holderLimit?: number, detail?: HomeRowDetail) {
  const key = queryKeys.home.coins(window, presaleIds, holderLimit);
  const list = detail === "market" && holderLimit === 1 && window === "24h";
  return queryOptions({
    queryKey: detail ? [...key, detail === "row" ? "row_details" : "rolling_market_details"] : key,
    queryFn: ({ client, signal, queryKey }) => readMarketWithCooldown(client.getQueryCache().find({ queryKey, exact: true }),
      (): Promise<MarketPage> => list ? readMarketList(client, queryKey, presaleIds, window, detail, signal) : fetchHomeCoins(presaleIds, window, signal, holderLimit, detail)),
    staleTime: list ? marketStaleTime : PUBLIC_STALE_MS,
    ...marketReadPolicy,
    // A coin page's Checks (Top 10, the dev's share) keep their last figures through one refresh that missed the
    // holder-health budget, as Trending's rows do, instead of blanking to "—".
    structuralSharing: (old, next) => retainMarketValues(old, keepTraderStats(old, next as HomeCoinsByIds)),
    enabled: presaleIds.length > 0,
  });
}

/**
 * The coin page's own read of its coin: a presale by its sale, any other by its coin type. Whoever wants that answer
 * asks through here, because another id or holder limit is another key, and the same coin is read twice.
 */
export function coinPageQuery({ coinType, presaleId }: Readonly<{ coinType: string | null; presaleId?: string | null }>) {
  const read = presaleId
    ? coinsByIdsQuery([presaleId], "24h", HOME_MAX_HOLDERS, "row")
    : coinsByIdsQuery(coinType ? [coinType] : [], "24h", undefined, "row");
  // The day open it carries is good for a minute: after a longer absence the header has no 24h move until this read.
  return { ...read, refetchOnWindowFocus: readOnReturn };
}

/**
 * That read's answer, for the press that opens the page, its visit record and a sale from the portfolio; null when the
 * read fails. It is watched until then, because TanStack ends a shared read when the last screen watching it closes.
 * `fresh` skips an answer already here.
 */
export async function coinPageAnswer(client: QueryClient, coin: Parameters<typeof coinPageQuery>[0], fresh = false): Promise<MarketPage | null> {
  const read = { ...coinPageQuery(coin), ...(fresh ? { staleTime: 0 } : {}) };
  const stop = new QueryObserver(client, read).subscribe(() => undefined);
  return client.fetchQuery(read).catch(() => null).finally(stop);
}

/**
 * The coins of the strip on a coin page. The next page needs most of them too, so leaving before they answer does not
 * end this read, as taking TanStack's `signal` would.
 */
export function recentCoinsQuery(ids: readonly string[]) {
  return queryOptions({
    ...coinsByIdsQuery(ids, "24h", 1, "market"),
    queryFn: ({ client, queryKey }) => readMarketWithCooldown(client.getQueryCache().find({ queryKey, exact: true }),
      () => readMarketList(client, queryKey, ids, "24h", "market")),
  });
}

/**
 * The coins the traders you follow bought, by id (at most `HOME_COINS_MAX_IDS`), with every figure their
 * Trending row shows. Public and keyed by the ids, so a coin's figures match its Trending row.
 */
export function followedFiguresQuery(presaleIds: readonly string[], window: HomeV1Window) {
  return queryOptions({
    queryKey: [...queryKeys.home.coins(window, presaleIds), "list_details"],
    queryFn: ({ client, signal, queryKey }) => readMarketList(client, queryKey, presaleIds, window, "row", signal),
    // A followed trader's new coin changes the ids: the coins that stayed keep their figures meanwhile.
    placeholderData: keepPreviousData,
    staleTime: marketStaleTime,
    ...marketReadPolicy,
    // Back on the tab the Following read refreshes; these figures do too, so an older row (a coin that
    // graduated meanwhile) never replaces its fresh one.
    refetchOnWindowFocus: true,
    structuralSharing: (old, next) => retainMarketValues(old, keepTraderStats(old, next as HomeCoinsByIds)),
    enabled: presaleIds.length > 0,
  });
}

/**
 * One sale's row as Home reads it, for its live raise, backers and status on a personal list (Following, Watchlist).
 * Public and keyed by the sale alone (the raise has no window), so every viewer shares the edge's answer. It sits
 * under the sale's detail key, so the hint bridge (`hintInvalidation`) reads it again on each activity hint, at its
 * 5 s floor, and on the sale's own commit and lifecycle changes.
 */
export function homeSaleRowQuery(presaleId: string) {
  return queryOptions({
    queryKey: [...queryKeys.presales.detail(presaleId), "home-row"],
    queryFn: ({ signal }) => fetchHomeCoins([presaleId], "24h", signal),
    // Each refresh keeps the furthest the sale has been seen, so an older edge answer never steps the row back.
    // No `select`: TanStack runs a function `structuralSharing` on selected data too, and this one reads the page.
    // Keep the cached answer when its values are unchanged.
    structuralSharing: (old, next) => replaceEqualDeep(old, keepSaleProgress(old, next as HomeCoinsByIds)),
    staleTime: PUBLIC_STALE_MS,
  });
}

/** Global PnL since launch, searched and paginated by the server. */
export function tradersQuery(window: HomeV1Window, query: HomeTradersQuery = HOME_TRADERS_DEFAULT_QUERY) {
  return queryOptions({
    queryKey: queryKeys.home.traders(socialHomeTradersPath(window, query) + "&markets=live"),
    queryFn: ({ signal }) => fetchHomeTraders(window, signal, query),
    placeholderData: keepPreviousData,
    staleTime: PUBLIC_STALE_MS,
  });
}

/** One coin's discussion: its posts with a why, paged. */
export function discussionQuery(presaleId: string) {
  return infiniteQueryOptions({
    queryKey: queryKeys.home.discussion(presaleId),
    queryFn: ({ pageParam, signal }) => fetchHomeDiscussion(presaleId, pageParam, signal),
    gcTime: 30 * 60_000,
    initialPageParam: null as string | null,
    getNextPageParam: (last: HomeDiscussionPage) => last.next_cursor,
    staleTime: PUBLIC_STALE_MS,
  });
}

type Token = AccessTokenSource;

type FollowingCoins = Extract<HomeFollowingResponse, { mode: "coins" }>;
type FollowingPreview = Extract<HomeFollowingResponse, { mode: "preview" }>;
type FollowingTape = Extract<HomeFollowingResponse, { mode: "tape" }>;

async function followingRead<Mode extends HomeFollowingResponse["mode"]>(getAccessToken: Token, body: HomeFollowingRequest, mode: Mode, signal?: AbortSignal, marketDetails = false): Promise<Extract<HomeFollowingResponse, { mode: Mode }>> {
  const answer = unwrapApiResult(await fetchHomeFollowing({ getAccessToken, signal }, body, marketDetails));
  if (answer.mode !== mode) throw new QueryTransientError("The Following read returned an unreadable response. Try again.", null, undefined, "invalid_response");
  return answer as Extract<HomeFollowingResponse, { mode: Mode }>;
}

/** The viewer's Following source: every coin a followed account touched in the window, one page at a time. */
export function followingCoinsQuery(getAccessToken: Token, scope: string, window: HomeV1Window, page: number, limit: number, marketDetails = false) {
  const key = queryKeys.me.home.following(scope, window, page, limit);
  return queryOptions({
    queryKey: marketDetails ? [...key, "rolling_market_details"] : key,
    queryFn: ({ signal }): Promise<FollowingCoins> => followingRead(getAccessToken, { mode: "coins", window, page, limit }, "coins", signal, marketDetails),
    placeholderData: keepPreviousData,
    staleTime: VIEWER_STALE_MS,
    ...marketReadPolicy,
    structuralSharing: (old, next) => retainMarketValues(old, next as FollowingCoins),
  });
}

/**
 * The viewer's Following source read page after page into one list, with market details, for a view that
 * keeps only some coins: the caller reads the next page while too few qualify.
 */
export function followingCoinPagesQuery(getAccessToken: Token, scope: string, window: HomeV1Window, limit: number) {
  return infiniteQueryOptions({
    queryKey: [...queryKeys.me.home.followingPages(scope, window, limit), "rolling_market_details"],
    queryFn: ({ pageParam, signal }): Promise<FollowingCoins> => followingRead(getAccessToken, { mode: "coins", window, page: pageParam, limit }, "coins", signal, true),
    initialPageParam: 1,
    getNextPageParam: (last: FollowingCoins) => (last.page < last.pages ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    staleTime: VIEWER_STALE_MS,
    ...marketReadPolicy,
    structuralSharing: (old, next) => {
      const pages = next as InfiniteData<FollowingCoins, number>;
      // A coin moves between pages as follows trade, so retain from every page read before, not the same index.
      const before = (old as InfiniteData<FollowingCoins, number> | undefined)?.pages;
      const held = before && { coins: before.flatMap((page) => page.coins), as_of: before[0]?.as_of };
      return { ...pages, pages: pages.pages.map((page) => retainMarketValues(held, page)) };
    },
  });
}

/** The followed participation of the sales on screen, in one read per batch. */
export function followingPreviewQuery(getAccessToken: Token, scope: string, window: HomeV1Window, presaleIds: readonly string[]) {
  return queryOptions({
    queryKey: queryKeys.me.home.preview(scope, window, presaleIds),
    queryFn: ({ signal }): Promise<FollowingPreview> => followingRead(getAccessToken, { mode: "preview", window, presale_ids: presaleIds }, "preview", signal),
    staleTime: VIEWER_STALE_MS,
    enabled: presaleIds.length > 0,
  });
}

/** The tape: the newest events by people the viewer follows, across every coin. */
export function followingTapeQuery(getAccessToken: Token, scope: string, window: HomeV1Window) {
  return queryOptions({
    queryKey: queryKeys.me.home.tape(scope, window),
    // `saidAtMs`: no later than the server said it, on this device's clock. The read is the viewer's own, so no cache holds it.
    queryFn: async ({ signal }): Promise<FollowingTape & Readonly<{ saidAtMs: number }>> => {
      const saidAtMs = Date.now();
      return { ...await followingRead(getAccessToken, { mode: "tape", window }, "tape", signal), saidAtMs };
    },
    staleTime: VIEWER_STALE_MS,
  });
}
