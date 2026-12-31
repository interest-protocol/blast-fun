import { isExactPoolCoin } from "@blast/server/config/exact-pool.ts";
import { classifyMissing, readMarketBatch, type MarketSnapshot } from "./market-batch.ts";
import { optionalSource } from "@blast/server/modules/social/optional-source.ts";
import { SMART_MONEY_PATH, type SmartMoneyPage, type SmartMoneySale } from "@blast/core/modules/social/contracts/smart-money.ts";
import type { HomeTraderResults } from "@blast/core/modules/social/contracts/trader-results.ts";
import { parseSale, parseSmartMoney, readSmartMoney } from "./smart-money.ts";
import { readListedTrader, type ListedTrader } from "./trader-pnl.ts";
import { parseTraderResults } from "./trader-results.ts";
import { readCoinSales, type TraderSales } from "./trader-sales.ts";
import { readSaleReplay } from "./sale-replay.ts";
import { TRADE_TRADER_ROUTE, TRADER_PROFILES_PATH, traderProfileKey, parseTradeTraderRequest, parseTraderProfilesRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { readSellReturns } from "./sell-returns.ts";
import { type TradeTraderResult, TAPE_TRADE_KINDS, readTradeTrader, readTradersFor } from "./trader-profiles.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import type { PresaleTermsReader } from "@blast/core/modules/presale/terms/index.ts";
import type { SocialConfig } from "@blast/core/modules/social/contracts/config.ts";
import { z } from "zod";
import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRequestContext, SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

import {
  SOCIAL_HOME_TRADERS_ROUTE,
  SOCIAL_HOME_ACTIVITY_STREAM_ROUTE,
  HOME_CURVE_PARAM,
  HOME_PRESALES_PARAM,
  HOME_PROMOTED_PARAM,
  isTrendingSort,
  HOME_DEX_VOLUME_PARAM,
  HOME_DEX_SIDES_PARAM,
  HOME_DEX_HOUR_PARAM,
  HOME_DEX_SWAPS_PARAM,
  HOME_TRADER_STATS_PARAM,
  HOME_PAST_LINE_PARAM,
  HOME_CURVE_LIQUIDITY_PARAM,
  HOME_LAUNCHER_PARAM,
  HOME_TOP25_PARAM,
  HOME_WINDOW_OPEN_PARAM,
  HOME_MOBILE_MARKET_PARAM,
  HOME_RECENT_BUYS_PARAM,
  HOME_RECENT_VOLUME_PARAM,
  HOME_RECENT_BUYS_WITH_USD,
  HOME_ROLLING_CHANGE_PARAM,
  HOME_TOP_HOLDERS,
  SOCIAL_HOME_ACTIVITY_ROUTE,
  SOCIAL_HOME_COINS_ROUTE,
  SOCIAL_HOME_DISCUSSION_ROUTE,
  SOCIAL_HOME_FOLLOWING_ROUTE,
  SOCIAL_HOME_ROUTE,
  type HomeTrendingWindow,
  type HomeWindow,
} from "@blast/core/modules/social/contracts/home.ts";
import { APP_HOME_COLUMNS, APP_HOME_ROUTE, type AppHome, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { appHomeFilterParams } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { SOCIAL_FEED_TRADE_KINDS } from "@blast/core/modules/social/contracts/feed.ts";
import { isTradingVisible } from "@blast/core/lib/social-flag.ts";
import { promotedSpotsRead } from "@blast/server/config/runtime-config.ts";
import { parseAppHomeRequest, readAppHome, readFilteredAppHomes, type AppHomeDatabases, type AppHomeOptions } from "@blast/server/modules/social/home/app-home.ts";
import type { AppHomeBases } from "@blast/server/modules/social/home/app-home-filtered.ts";
import { createTrendingPages } from "./trending-pages.ts";
import { FILLING_CURVES_BASE, LANE_CURVES_BASE, homeDiscoverBaseKey, parseHolderLimit, parseHomeCoinsWindow, parsePresaleIds, readHomeCoinsByIds, readHomeDiscover, readHomeDiscoverBase, takesPaidSpots, type HomeBaseStage, type HomeDiscoverBase, type HomeReadContext } from "@blast/server/modules/social/home/coins.ts";
import { parseDiscussionQuery, readHomeDiscussion } from "@blast/server/modules/social/home/discussion.ts";
import { readHomeFollowing } from "@blast/server/modules/social/home/following.ts";
import { readFollowingRequest } from "@blast/server/modules/social/home/following-request.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { READ_STEP_SAMPLE_RATE, readStep } from "@blast/server/modules/social/read-steps.ts";
import { sharedLoad, type ReadCache, type ReadLoad, type SharedPublicRead } from "@blast/server/modules/social/read-cache.ts";
import type { HomeCoinsPage, HomeCoinsByIds, HomeActivityStreamPage, HomeThreadPage } from "@blast/core/modules/social/contracts/home.ts";
import { livePnlMarkets } from "../portfolio/pnl-route.ts";
import { HOME_TRADER_CANDIDATES_DEFAULT, parseTradersQuery, readHomeTraders, type TraderLedger } from "@blast/server/modules/social/home/traders.ts";
import { WEEK_TRADERS_ROUTE } from "@blast/core/modules/social/contracts/week-traders.ts";
import { readWeekTraders, type WeekProfits } from "@blast/server/modules/social/home/week-traders.ts";
import { parseHomeQuery } from "@blast/server/modules/social/home/rank.ts";
import { visibleKinds } from "@blast/server/modules/social/home/sql.ts";
import { parseThreadQuery, readHomeThread } from "@blast/server/modules/social/home/thread.ts";
import { parseActivityStreamQuery, readHomeActivityStream, readRecentBuys, type RecentBuys } from "./activity-stream.ts";
import {
  SOCIAL_HOME_HOLDERS_ROUTE,
  HOME_MARKET_POOL_PRICE_PARAM,
  SOCIAL_HOME_MARKET_ROUTE,
  SOCIAL_HOME_MY_TRADES_ROUTE,
  SOCIAL_HOME_TRADES_ROUTE,
  type HomeChartTradesPage,
  type HomeCoinMarket,
  type HomeHoldersPage,
} from "@blast/core/modules/social/contracts/coin-market.ts";
import { parseChartTradesQuery, readChartTrades } from "@blast/server/modules/social/home/chart-trades.ts";
import { parseAfterRank, parseAllTraders, parseCoinInsights, parseHolderWallet, parseHoldersAverageBuy, parseHoldersBuys, parseHoldersExits, parseHoldersReceived, parseHoldersLimit, parseHoldersWhy, readHomeHolders } from "@blast/server/modules/social/home/holders.ts";
import { createFilterBatches } from "@blast/server/modules/social/home/filter-batches.ts";
import { limitedReads } from "@blast/server/modules/social/home/limited-reads.ts";
import { parseMarketCoin, readHomeMarket } from "@blast/server/modules/social/home/market.ts";
import type { PoolNetHold } from "@blast/server/modules/social/home/pool-sides.ts";
import { parseOptIn, type HolderHealthHold } from "@blast/server/modules/social/home/trader-stats.ts";

/** How long a filtered app Home waits for the build ahead of it (with its own build, about the fleet read's 10 s lease), and how many may wait at once. */
const FILTERED_BUILD_WAIT_MS = 8_000;
const FILTERED_BUILD_QUEUE = 8;
/** Ours: how long a filter waits for others pressed at the same moment, to go in one build. Far below a build's own seconds. */
const FILTERED_GATHER_MS = 100;
/**
 * Ours: how many of the builds' turns (`buildReads`) the filtered builds may hold at once in one process. The curves every
 * filter shares take at most one of them, so a slow refresh of those never holds the rows. Inside the
 * builds' turns, not beside them, so app Home as a whole still leaves the replica pool a connection for other reads.
 * An ordinary board waits with them only when it joins a base a filter started (the whole list, its sales).
 */
const FILTERED_READS = 2;
/** How long one app Home read waits for its turn, as long as it would for a connection (`DATABASE_CONNECT_TIMEOUT_MS`). */
const BUILD_READ_WAIT_MS = 5_000;
/**
 * Ours: how long a read waits behind its own build's other reads. They are sent
 * together and run two or three at a time, so on a slow database the last of them waits longer than one for a free turn should.
 */
const OWN_READ_WAIT_MS = 10_000;

export type SocialHomeRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The read replica in production (`socialFeedDatabase`). Resolved per request. */
  database: () => ReadableDatabase;
  /** The primary (`socialPortfolioDatabase`), for who shares a portfolio and the people on the page. The indexed wallet history reads the replica. */
  ledgerDatabase: () => ReadableDatabase;
  /** The accounts' wallets with their kinds (`socialAccounts`), as the profile's P&L reads them. */
  wallets: SocialAccountWalletLister;
  /** The tuning values of the item mapper (`getSocialConfig`), for the discussion view. */
  config: () => Promise<SocialConfig>;
  /** The sales' terms (`createPresaleTermsReader`), for FDV; null when the projection is not configured. */
  terms: PresaleTermsReader | null;
  trackedPoolMarket?: HomeReadContext["trackedPoolMarket"];
  trackedPoolLaunches?: HomeReadContext["trackedPoolLaunches"];
  /** The replica in a short transaction with a statement timeout, for Discover's optional hour count and five-minute volume; without it both are skipped. */
  boundedRead?: HomeReadContext["boundedRead"];
  now?: () => number;
  /** The fleet-wide tier for Discover pages (`publicReadCache("social")`); without it each process reads its own. */
  shared?: SharedPublicRead;
  caches?: Readonly<{
    discover?: ReadCache<HomeCoinsPage>;
    /** One window read shared by every sort, filter and page of that window. */
    discoverBase?: ReadCache<HomeDiscoverBase>;
    /** Every filling curve, the largest base: read only while a board is filtered, and served stale while it refreshes. */
    fillingCurves?: ReadCache<HomeDiscoverBase>;
    /** The app Home's answer per window. */
    appHome?: ReadCache<AppHome>;
    appHomeFiltered?: ReadCache<AppHome>;
    coins?: ReadCache<HomeCoinsByIds>;
    marketRows?: ReadCache<MarketSnapshot>;
    portfolios?: TraderLedger["cache"];
    activity?: ReadCache<HomeActivityStreamPage>;
    recentBuys?: ReadCache<RecentBuys>;
    thread?: ReadCache<HomeThreadPage>;
    market?: ReadCache<HomeCoinMarket>;
    holders?: ReadCache<HomeHoldersPage>;
    smartMoney?: ReadCache<SmartMoneyPage>;
    saleReplay?: ReadCache<SmartMoneySale>;
    /** The figures behind Traders to follow, of nobody by name, minutes old at most (`week-traders.ts`). */
    weekProfits?: ReadCache<WeekProfits>;
    /** One listed account's lists. A miss is kept too. */
    traderResults?: ReadCache<ListedTrader | null>;
    /** The sales behind those lists. */
    traderSales?: ReadCache<TraderSales>;
    /** Who made one fill, by its cursor: the live tape asks for the same one from every tab at once. */
    tradeTrader?: ReadCache<TradeTraderResult>;
    trades?: ReadCache<HomeChartTradesPage>;
    /** Each coin's last good holder health, for a Discover page whose read misses its budget. */
    holderHealth?: HolderHealthHold;
    /** Each coin's last good net per window, for a page whose pool sides read misses its budget. */
    poolNets?: PoolNetHold;
  }>;
  /** `BLAST_HOME_NET_FROM_SIDES`: false takes every net from the per-trade reads, never the pool sides (`HomeReadContext.netFromSides`). */
  netFromSides?: boolean;
  /** Process-wide cap across distinct min-cap values and metric modes. */
  filteredBuilds?: number;
  /** `BLAST_HOME_BUILD_READS`: replica reads the app Home's builds send at once in this process (`limitedReads`); without it they are not limited. */
  buildReads?: number;
  /** `BLAST_HOME_TRADER_CANDIDATES`: accounts the traders leaderboard prices per window (`HomeTradersContext.candidates`). */
  traderCandidates?: number;
  /**
   * `BLAST_HOME_TRADERS_INFRA_RANK`, off by default: the traders board and Home's pro traders rank from
   * blast-infra's all-time PnL ranking (`home/account-pnl-rank.ts`).
   */
  tradersInfraRank?: boolean;
  readTraders?: typeof readHomeTraders;
}>;

/**
 * The Home routes (contract in `contracts/home.ts`). The public reads:
 * no authentication (no token or cookie is read), bucket `social_read`, a
 * 200 publicly cached (`SOCIAL_PUBLIC_CACHE_CONTROL`); errors `no-store`.
 * The Following read: account required, bucket `social_read`, every answer
 * `private, no-store`, through the kit's transaction on the primary.
 */
export function createSocialHomeRoutes(dependencies: SocialHomeRouteDependencies) {
  const { kit, database, ledgerDatabase, wallets, config, terms, trackedPoolMarket, trackedPoolLaunches } = dependencies;
  const now = dependencies.now ?? Date.now;
  const trendingPages = createTrendingPages(dependencies.shared, now);
  const buildReadSlots = dependencies.buildReads === undefined ? null : createSemaphore(dependencies.buildReads);
  // A refresh nobody waits for leaves one of the builds' turns to a person's build (a cold window, a filter).
  const backgroundReadSlots = dependencies.buildReads === undefined ? null : createSemaphore(Math.max(1, dependencies.buildReads - 1));
  // Never more than the builds' turns, so a filter's reads wait behind each other here, where they may take longer.
  const filteredReadSlots = createSemaphore(Math.min(FILTERED_READS, dependencies.buildReads ?? FILTERED_READS));
  const filteredCurvesSlots = createSemaphore(1);
  // Only a miss in both caches joins a build.
  const filteredBoard = createFilterBatches(createSemaphore(dependencies.filteredBuilds ?? 1), {
    gatherMs: FILTERED_GATHER_MS, waitMs: FILTERED_BUILD_WAIT_MS, maxWaiting: FILTERED_BUILD_QUEUE,
  });
  const context = (ctx: SocialRequestContext) => ({ nowMs: now(), hiddenKinds: ctx.hiddenKinds, terms, trackedPoolLaunches });
  const wantsMobileMarket = (params: URLSearchParams) => params.get(HOME_MOBILE_MARKET_PARAM) === "1";
  /** The row's pool liquidity: asked for with the market figures by `live_metrics=1`, alike on Discover and the by-ids read. */
  const wantsPoolLiquidity = (params: URLSearchParams) => wantsMobileMarket(params) && params.get("live_metrics") === "1";
  const marketOptions = (params: URLSearchParams) => ({
    includeMobileMarket: wantsMobileMarket(params),
    includeLiveInputs: wantsMobileMarket(params) && params.get("live_inputs") === "1",
    includeRollingChange: wantsMobileMarket(params) && params.get(HOME_ROLLING_CHANGE_PARAM) === "1",
    includeDexVolume: params.get(HOME_DEX_VOLUME_PARAM) === "1",
    includeCurve: params.get(HOME_CURVE_PARAM) === "1",
  });
  /**
   * Trending's row figures, opt-in by parameter: physical swaps with their trade sides, a day read's hour
   * and the trader stats. Discover and the by-ids read take the same set, so a coin read
   * by id shows the figures its Trending row does. `key` holds only the flags that are on.
   */
  const detailOptions = (params: URLSearchParams, window: HomeTrendingWindow, market: ReturnType<typeof marketOptions>) => {
    // The swap counts come from the DEX volume read, so asking for them turns it on.
    const includeDexSwaps = params.get(HOME_DEX_SWAPS_PARAM) === "1";
    const includeDexSides = includeDexSwaps && params.get(HOME_DEX_SIDES_PARAM) === "1";
    // Only a day read counts the hour, so only a day read keys on it.
    const includeDexHour = includeDexSwaps && window === "24h" && params.get(HOME_DEX_HOUR_PARAM) === "1";
    const includeRecentVolume = params.get(HOME_RECENT_VOLUME_PARAM) === "1";
    const includeMinuteChange = window === "1m" && market.includeMobileMarket && params.get("minute_change") === "1";
    // Every read carries the hour's and the day's open, so only the windows between and beyond ask for theirs.
    const includeShortOpen = (window === "5m" || window === "6h") && market.includeLiveInputs && params.get(HOME_WINDOW_OPEN_PARAM) === "1";
    const includeTraderStats = params.get(HOME_TRADER_STATS_PARAM) === "1";
    // Parsed on every read, so a bad value is refused; only trader stats carry them, so only they key on them.
    const includeTop25 = parseOptIn(params, HOME_TOP25_PARAM) && includeTraderStats;
    const includeLauncher = parseOptIn(params, HOME_LAUNCHER_PARAM) && includeTraderStats;
    const includePastLine = params.get(HOME_PAST_LINE_PARAM) === "1";
    const includeCurveLiquidity = wantsPoolLiquidity(params) && params.get(HOME_CURVE_LIQUIDITY_PARAM) === "1";
    return {
      options: {
        includeDexVolume: market.includeDexVolume || includeDexSwaps, includeDexSwaps, includeDexSides, includeDexHour, includeRecentVolume, includeTraderStats, includeTop25, includeLauncher, includePastLine, includeCurveLiquidity,
        includeWindowOpen: includeMinuteChange || includeShortOpen,
        boundedRead: includeDexHour || includeRecentVolume || includeTraderStats ? dependencies.boundedRead : undefined,
        holderHealth: includeTraderStats ? dependencies.caches?.holderHealth : undefined,
        netFromSides: dependencies.netFromSides ?? true,
        poolNets: includeTraderStats ? dependencies.caches?.poolNets : undefined,
      },
      // Only the new flags extend a key, so every existing URL keeps its cache entry.
      key: ([
        [HOME_DEX_SWAPS_PARAM, includeDexSwaps], [HOME_DEX_SIDES_PARAM, includeDexSides], [HOME_DEX_HOUR_PARAM, includeDexHour], [HOME_RECENT_VOLUME_PARAM, includeRecentVolume],
        [HOME_TRADER_STATS_PARAM, includeTraderStats], [HOME_TOP25_PARAM, includeTop25], [HOME_LAUNCHER_PARAM, includeLauncher], ["minute_change", includeMinuteChange],
        [HOME_WINDOW_OPEN_PARAM, includeShortOpen], [HOME_PAST_LINE_PARAM, includePastLine], [HOME_CURVE_LIQUIDITY_PARAM, includeCurveLiquidity],
      ] as const).flatMap(([flag, on]) => (on ? [flag] : [])),
    };
  };
  const publicRead = { auth: "none", bucket: "social_read", cache: "public" } as const;
  /** One window's Discover base for a stage, shared by every sort, filter and page of it (and the app Home) in this process and the fleet. */
  const discoverBase = async (db: ReadableDatabase, window: HomeTrendingWindow, stage: HomeBaseStage, ctxRead: HomeReadContext, readAt: (ms: number) => void): Promise<HomeDiscoverBase> => {
    const { shared, caches } = dependencies;
    const loadBase: ReadLoad<HomeDiscoverBase> = (baseReadAt) => readStep("home_discover", "base",
      () => readHomeDiscoverBase(db, window, stage, ctxRead, shared && { shared, now, readAt: baseReadAt }),
      { window });
    const cache = stage === FILLING_CURVES_BASE ? caches?.fillingCurves : caches?.discoverBase;
    if (!cache) return loadBase(readAt);
    let built = false;
    const value = await cache.read(homeDiscoverBaseKey(window, stage, ctxRead), (baseReadAt) => {
      built = true;
      return loadBase(baseReadAt);
    }, (_, baseReadAt) => readAt(baseReadAt));
    // A window already in flight also counts as reused.
    observeMetric("social.home_discover_base", { window, outcome: built ? "built" : "reused" }, { sampleRate: READ_STEP_SAMPLE_RATE });
    return value;
  };
  /**
   * The app Home (`contracts/app-home.ts`): two bases of the window (the
   * fullest filling curves, and the whole list with its presales and paid coins), cached like Discover's, and one
   * answer per window, visibility and normalized options for the fleet. Every filtered board shares one base of
   * all filling curves in place of the first, so a new filter costs its own rows only, read two
   * at a time (`FILTERED_READS`), and filters pressed together share one build (`createFilterBatches`). One build carries
   * the DEX swap counts with their split; each response projects them to what
   * its URL asked for (`appHomeView`), so counts and sides share that build.
   */
  const appHome = (
    window: HomeWindow, hiddenKinds: HomeReadContext["hiddenKinds"], options: AppHomeOptions = {},
  ): readonly [string, ReadLoad<AppHome>] => {
    const { filters } = options;
    const live = { ...options, boundedRead: dependencies.boundedRead };
    const build = async <T>(
      readAt: (ms: number) => void, background: boolean, assemble: (db: AppHomeDatabases, context: HomeReadContext, bases: AppHomeBases) => Promise<T>,
    ): Promise<T> => {
      // Its clock is the build's own: a refresh can wait for its turn first.
      const ctxRead: HomeReadContext = {
        nowMs: now(), hiddenKinds, terms, trackedPoolLaunches, trackedPoolMarket,
        includeMobileMarket: true, includeLiveInputs: true, includeRollingChange: true, includeDexVolume: true, includeCurve: true,
        includeRecentBuys: true, includeRecentBuyUsd: true, includePresales: false, includeDexSwaps: true, includeDexSides: true,
      };
      // The windows' refreshes take turns (`homeReadCaches`), but one alone is still a dozen reads and more: unlimited, they fill the replica
      // pool and slow each other and every other read. A Discover page waits with them only when it joins a base
      // they started.
      // The one read outside these turns is the listed pools' quote prices (`readTrackedPoolMarket`): a lookup by key, kept for the whole process.
      // A filter is always somebody's, so it never runs in the background.
      const share = filters ? filteredReadSlots : background && backgroundReadSlots;
      // Without a share of its own, a build waits here behind its own reads too.
      const turns = buildReadSlots ? limitedReads(database(), buildReadSlots, share ? BUILD_READ_WAIT_MS : OWN_READ_WAIT_MS) : database();
      const db = share ? limitedReads(turns, share, OWN_READ_WAIT_MS) : turns;
      const [curves, sales] = await Promise.all([
        filters ? discoverBase(limitedReads(db, filteredCurvesSlots, OWN_READ_WAIT_MS), window, FILLING_CURVES_BASE, ctxRead, readAt) : discoverBase(db, window, LANE_CURVES_BASE, ctxRead, readAt),
        // Trending's own base with its presales and paid coins (`presales=1&promoted=1`, shared with it): the lanes take the sales
        // raising now (`raisingSales`) and the coins with a paid place (`paidLaneCoins`), and Graduated its coins.
        optionalSource("app_home_sales", () => discoverBase(db, window, "all", { ...ctxRead, includePresales: true, includePromoted: promotedSpotsRead() }, readAt), undefined),
      ]);
      // Without it the lanes hold their curves alone, and Graduated reads the plain list: read only then, and never for a build that failed.
      // A copy, so Graduated is still assembled apart from the lanes' sales: how deep `readTopHolders` looks depends on the coins read together.
      const all = sales ? { ...sales } : await discoverBase(db, window, "all", ctxRead, readAt);
      return assemble({ replica: db, primary: ledgerDatabase() }, ctxRead, { curves, all, ...(sales && { sales }) });
    };
    // Equal filters share one normalized key.
    const board = [window, hiddenKinds, ...(options.liveMetrics ? ["live_metrics"] : [])];
    const key = JSON.stringify([...board, ...(filters ? [appHomeFilterParams(filters).toString()] : [])]);
    // The version changes with the rules, so a release never serves the other build's lists.
    const load: ReadLoad<AppHome> = filters
      ? (readAt) => filteredBoard(JSON.stringify(board), filters, (take, batchReadAt) => {
        // A filter can join after the bases were read: its board is as old as the build, not as its own request.
        batchReadAt(now());
        return build(batchReadAt, false, (db, ctxRead, bases) => readFilteredAppHomes(db, window, ctxRead, bases, take(), live));
      }, readAt)
      : (readAt, background = false) => build(readAt, background, (db, ctxRead, bases) => readAppHome(db, window, ctxRead, bases, live));
    return [key, sharedLoad(dependencies.shared, `app.home:v6:${key}`, load, now)];
  };
  return Object.freeze({
    DISCOVER: kit.route({ name: SOCIAL_HOME_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const query = parseHomeQuery(params);
      const recentBuys = params.get(HOME_RECENT_BUYS_PARAM);
      const includeRecentBuyUsd = recentBuys === HOME_RECENT_BUYS_WITH_USD;
      // Presales not trading yet, and live curves traded in the window, are Trending candidates only: the other orders rank traded markets.
      const includePresales = params.get(HOME_PRESALES_PARAM) === "1" && isTrendingSort(query.sort);
      const market = marketOptions(params);
      const details = detailOptions(params, query.window, market);
      const includePoolLiquidity = wantsPoolLiquidity(params);
      // With live curves listed, a paid coin the list leaves out has no trade in the window, so it can never outrank the first place somebody earned.
      const includePromoted = params.get(HOME_PROMOTED_PARAM) === "1" && includePresales && takesPaidSpots(query) && promotedSpotsRead();
      const ctxRead = {
        ...context(ctx), ...market, ...details.options,
        includePoolLiquidity, includePromoted, trackedPoolMarket, includeRecentBuys: recentBuys === "1" || includeRecentBuyUsd, includeRecentBuyUsd, includePresales,
      };
      const { shared, caches } = dependencies;
      const load: ReadLoad<HomeCoinsPage> = (readAt) => {
        const db = database();
        return readHomeDiscover(db, query, ctxRead, () => discoverBase(db, query.window, query.stage, ctxRead, readAt), trendingPages);
      };
      const key = JSON.stringify([query, ctxRead.hiddenKinds, ctxRead.includeMobileMarket, ctxRead.includeLiveInputs, ctxRead.includeRollingChange, ctxRead.includeDexVolume, ctxRead.includeCurve, ctxRead.includeRecentBuys, ctxRead.includeRecentBuyUsd, ctxRead.includePresales, ...details.key, ...(includePoolLiquidity ? ["pool_liquidity"] : []), ...(includePromoted ? [HOME_PROMOTED_PARAM] : [])]);
      return cachedResponse(ctx, caches?.discover, key, sharedLoad(shared, `home.discover:v2:${key}`, load, now), { now });
    }),
    /**
     * The app Home (`contracts/app-home.ts`): one answer per window, visibility and normalized options for the fleet.
     */
    APP_HOME: kit.route({ name: APP_HOME_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const { window, ...options } = parseAppHomeRequest(params);
      const [key, load] = appHome(window, ctx.hiddenKinds, options);
      const cache = options.filters ? dependencies.caches?.appHomeFiltered : dependencies.caches?.appHome;
      return cachedResponse(ctx, cache, key, load, {
        now,
        project: (value) => appHomeView(value, { dexSwaps: params.has(HOME_DEX_SWAPS_PARAM), dexSides: params.has(HOME_DEX_SIDES_PARAM) }),
      });
    }),
    /**
     * The same answer outside a request, as the website asks for it (`live_metrics=1`, trades hidden by the
     * same flag as the route's), so both share one build: the Home lane publisher (`lanes-publisher.ts`)
     * reads it and shares the lanes with every tab.
     */
    readAppHome(window: HomeWindow): Promise<AppHome> {
      const [key, load] = appHome(window, isTradingVisible() ? [] : SOCIAL_FEED_TRADE_KINDS, { liveMetrics: true });
      const cache = dependencies.caches?.appHome;
      // The lanes keep their shape: no swap counts.
      const view = (value: AppHome) => appHomeView(value, { dexSwaps: false, dexSides: false });
      return (cache ? cache.read(key, load, undefined, { background: true }) : load(() => {})).then(view);
    },
    COINS: kit.route({ name: SOCIAL_HOME_COINS_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const ids = parsePresaleIds(params);
      const window = parseHomeCoinsWindow(params);
      const holderLimit = parseHolderLimit(params, ids.length);
      const market = marketOptions(params);
      const details = detailOptions(params, window, market);
      const includePoolLiquidity = wantsPoolLiquidity(params);
      const includeRecordedHigh = includePoolLiquidity && ids.length === 1 && params.get("recorded_high") === "1";
      const ctxRead = { ...context(ctx), holderLimit, ...market, ...details.options, includePoolLiquidity, includeRecordedHigh,
        trackedPoolMarket: trackedPoolMarket && (() => trackedPoolMarket(ids.length === 1 ? ids[0] : undefined)) };
      const visibility = params.get("by_coin") === "1" && params.get("visibility") === "1";
      const key = [ids, window, ctxRead.hiddenKinds, ctxRead.includeMobileMarket, ctxRead.includeLiveInputs, ctxRead.includeRollingChange, ctxRead.includeDexVolume, ctxRead.includeCurve, ...(holderLimit === HOME_TOP_HOLDERS ? [] : [holderLimit]), ...details.key, ...(includePoolLiquidity ? ["pool_liquidity"] : []), ...(includeRecordedHigh ? ["recorded_high"] : [])];
      const cache = dependencies.caches?.marketRows;
      // A partial miss must never turn a list into a single, exact prerelease lookup.
      const mixedExact = ids.length > 1 && ids.some(isExactPoolCoin);
      if (cache && params.get("by_coin") === "1" && !mixedExact && !includeRecordedHigh && holderLimit <= HOME_TOP_HOLDERS) {
        // Keep every visibility, window and detail dimension of the existing page key.
        const scope = JSON.stringify(key.slice(1));
        const read = async (keys: readonly string[]) => {
          const db = database();
          const page = await readHomeCoinsByIds(db, keys, window, {
            ...ctxRead, trackedPoolMarket: trackedPoolMarket && (() => trackedPoolMarket(keys.length === 1 ? keys[0] : undefined)),
          });
          return classifyMissing(db, page);
        };
        return cachedResponse(ctx, undefined, scope, readAt =>
          readMarketBatch(ids, window, scope, cache, read, readAt, visibility), { now });
      }
      const load = async () => {
        const db = database();
        const page = await readHomeCoinsByIds(db, ids, window, ctxRead);
        return visibility ? classifyMissing(db, page) : page;
      };
      return cachedResponse(ctx, dependencies.caches?.coins, JSON.stringify(visibility ? [...key, "visibility"] : key), load);
    }),
    TRADERS: kit.route({ name: SOCIAL_HOME_TRADERS_ROUTE, ...publicRead, cache: "public-fresh" }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const trader = parseTraderResults(params);
      if (trader?.coin) {
        const { callsign, coin } = trader;
        const { traderResults: results, traderSales: sales } = dependencies.caches ?? {};
        return cachedResponse(ctx, undefined, callsign, (readAt) =>
          readCoinSales({ replica: database(), primary: ledgerDatabase(), wallets, results, sales }, callsign, coin, readAt), { fresh: true, now });
      }
      if (trader) {
        return cachedResponse(ctx, dependencies.caches?.traderResults, trader.callsign,
          () => readListedTrader(database(), ledgerDatabase(), trader.callsign), { fresh: true, project: listedResults });
      }
      const { window, ...query } = parseTradersQuery(params);
      return ctx.json(await (dependencies.readTraders ?? readHomeTraders)(database(), window, { ...context(ctx), portfolios: { db: ledgerDatabase(), wallets, cache: dependencies.caches?.portfolios, shared: dependencies.shared }, candidates: dependencies.traderCandidates, infraRank: dependencies.tradersInfraRank, liveMarkets: livePnlMarkets(params) }, query));
    }),
    WEEK_TRADERS: kit.route({ name: WEEK_TRADERS_ROUTE, auth: "if_sent", account: "resolve", bucket: "social_read", cache: "private" }, async (ctx) =>
      ctx.json(await readWeekTraders(database(), {
        primary: ledgerDatabase(), wallets, cache: dependencies.caches?.weekProfits, readerId: ctx.account?.account_id ?? null,
        candidates: dependencies.traderCandidates ?? HOME_TRADER_CANDIDATES_DEFAULT, kinds: visibleKinds(ctx.hiddenKinds), nowMs: now(),
      }))),
    ACTIVITY_STREAM: kit.route({ name: SOCIAL_HOME_ACTIVITY_STREAM_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const ctxRead = context(ctx);
      if (params.size === 1 && params.get("recent") === "buys") {
        return cachedResponse(ctx, dependencies.caches?.recentBuys, JSON.stringify(ctxRead.hiddenKinds), () => readRecentBuys(database(), ctxRead));
      }
      const query = parseActivityStreamQuery(params);
      return cachedResponse(ctx, dependencies.caches?.activity, JSON.stringify([query, ctxRead.hiddenKinds]), () => readHomeActivityStream(database(), query, ctxRead));
    }),
    ACTIVITY: kit.route({ name: SOCIAL_HOME_ACTIVITY_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const query = parseThreadQuery(params);
      const at = socialSingle(params, "at");
      const checkpoint = at === null ? undefined : socialParameter(
        z.string().regex(/^(0|[1-9][0-9]{0,15})$/).transform(Number).pipe(z.int()),
        at,
        "at",
      );
      // Share the CDN read for a checkpoint, but leave a lagging replica's response uncached.
      const load = () => readHomeThread(database(), {
        ...query,
        nowMs: now(),
        hiddenKinds: ctx.hiddenKinds,
        actors: { kind: "everyone" },
        ...(checkpoint === undefined ? {} : { minimumMarketCheckpoint: checkpoint }),
      });
      return cachedResponse(ctx, dependencies.caches?.thread, JSON.stringify([query, checkpoint, ctx.hiddenKinds]), load);
    }),
    DISCUSSION: kit.route({ name: SOCIAL_HOME_DISCUSSION_ROUTE, ...publicRead }, async (ctx) => {
      const query = parseDiscussionQuery(new URL(ctx.request.url).searchParams);
      return ctx.json(await readHomeDiscussion(database(), query, { config: await config(), nowMs: now(), hiddenKinds: ctx.hiddenKinds }));
    }),
    MARKET: kit.route({ name: SOCIAL_HOME_MARKET_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const coin = parseMarketCoin(params);
      const returns = params.get("returns") === "1";
      const poolPrice = params.get(HOME_MARKET_POOL_PRICE_PARAM) === "1";
      const ctxRead = { ...context(ctx), returns, poolPrice };
      return cachedResponse(ctx, dependencies.caches?.market, JSON.stringify([coin, ctxRead.hiddenKinds, returns, poolPrice]), () => readHomeMarket(database(), coin, ctxRead));
    }),
    // A holder is named only while its owner shares the portfolio: never served stale, as Home's traders are not.
    HOLDERS: kit.route({ name: SOCIAL_HOME_HOLDERS_ROUTE, ...publicRead, cache: "public-fresh" }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const coin = parseMarketCoin(params);
      const limit = parseHoldersLimit(params);
      const ctxRead = { ...context(ctx), trackedPoolMarket: trackedPoolMarket && (() => trackedPoolMarket(coin)), afterRank: parseAfterRank(params), exits: parseHoldersExits(params), buys: parseHoldersBuys(params), received: parseHoldersReceived(params), why: parseHoldersWhy(params), averageBuy: parseHoldersAverageBuy(params), holderWallet: parseHolderWallet(params), insights: parseCoinInsights(params), allTraders: parseAllTraders(params), boundedRead: dependencies.boundedRead, primary: ledgerDatabase };
      const day = ctxRead.insights ? Math.floor(ctxRead.nowMs / 86_400_000) : null;
      const key = JSON.stringify([coin, limit, ctxRead.afterRank, ctxRead.hiddenKinds, ctxRead.exits, ctxRead.buys, ctxRead.received, ctxRead.why, ctxRead.averageBuy, ctxRead.holderWallet, day, ctxRead.insights && ctxRead.allTraders]);
      const response = await cachedResponse(ctx, dependencies.caches?.holders, key, () => readHomeHolders(database(), coin, limit, ctxRead), { fresh: true });
      // Do not cache yesterday’s cohort at the edge across midnight UTC.
      if (day !== null && now() >= (day + 1) * 86_400_000 - 10_000) response.headers.set("cache-control", "no-store");
      return response;
    }),
    TRADES: kit.route({ name: SOCIAL_HOME_TRADES_ROUTE, ...publicRead }, async (ctx) => {
      const query = parseChartTradesQuery(new URL(ctx.request.url).searchParams);
      const ctxRead = context(ctx);
      return cachedResponse(ctx, dependencies.caches?.trades, JSON.stringify([query, ctxRead.hiddenKinds]), () => readChartTrades(database(), query, null, ctxRead));
    }),
    SMART_MONEY: kit.route({ name: `GET ${SMART_MONEY_PATH}`, ...publicRead, cache: "public-fresh" }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const sale = parseSale(params);
      const query = sale ?? parseSmartMoney(params);
      if (ctx.hiddenKinds.some((kind) => TAPE_TRADE_KINDS.has(kind))) throw new SocialRouteError("not_found");
      if (typeof query === "string") {
        return cachedResponse(ctx, dependencies.caches?.saleReplay, query, () => readSaleReplay(database(), query), { fresh: true });
      }
      return cachedResponse(ctx, dependencies.caches?.smartMoney, JSON.stringify(query),
        () => readSmartMoney(database(), ledgerDatabase(), query), { fresh: true });
    }),
    // Names stand beside what a wallet holds and made, so the answer depends on who asks: a session that does not check out is refused, not taken for a visitor.
    TRADER_PROFILES: kit.route({ name: `GET ${TRADER_PROFILES_PATH}`, auth: "if_sent", account: "resolve", bucket: "social_read", cache: "private" }, async (ctx) => {
      const traders = parseTraderProfilesRequest(new URL(ctx.request.url), now());
      if (!traders) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "traders" } });
      const db = database();
      const read = readTradersFor(db, traders, ctx.account && { accountId: ctx.account.account_id, primary: ledgerDatabase() });
      if (!traders.some((trader) => trader.position)) return ctx.json((await read).profiles);
      const [{ profiles, blocked }, returns] = await Promise.all([
        read,
        ctx.hiddenKinds.includes("trade_sell") ? {} : readSellReturns(db, traders),
      ]);
      const told = traders.flatMap((trader) => trader.position && !blocked.has(traderProfileKey(trader)) ? [trader.position] : []);
      return ctx.json({ profiles, sellReturns: Object.fromEntries(Object.entries(returns).filter(([position]) => told.includes(position))) });
    }),
    // One trade, one URL: the live tape asks from every tab at once, so the answer is shared for 10 s
    // at the edge and the origin reads it once (`contracts/trader-profiles.ts`). The trade carries
    // its own actor and time, so no wallet address goes into a path any proxy logs.
    TRADE_TRADER: kit.route({ name: TRADE_TRADER_ROUTE, auth: "none", bucket: "social_read", cache: "public-fresh" }, async (ctx) => {
      const url = new URL(ctx.request.url);
      const activityId = parseTradeTraderRequest(url);
      const withReturn = url.search === "?return=1";
      if (!activityId) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "trade" } });
      // While trading is hidden a trade is not a thing this deployment shows at all, so it names
      // nobody, exactly as the sibling trade reads leave the trade kinds out. Resolved once per
      // request from the environment rather than from the caller, so the shared answer stays shared.
      if (ctx.hiddenKinds.some((kind) => TAPE_TRADE_KINDS.has(kind))) return ctx.json(withReturn ? { profile: null } : null);
      // Coalesced per cursor, like every other shared read here, because the edge is not a guarantee:
      // its cache is per region and best-effort, every tab gets the fill in the same instant, and a
      // miss is uncached by design while the replica catches up. This is what actually holds the
      // database to one read per fill per process, whatever the edge does above it. Never stale: a
      // trader who has gone private must not be named a moment longer than the window allows.
      return cachedResponse(ctx, dependencies.caches?.tradeTrader, activityId + url.search, () => readTradeTrader(database(), activityId, withReturn), { fresh: true });
    }),
    MY_TRADES: kit.route(
      { name: SOCIAL_HOME_MY_TRADES_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
      async (ctx) => {
        const query = parseChartTradesQuery(new URL(ctx.request.url).searchParams, true);
        const addresses = (await wallets.wallets(ctx.account!.account_id)).map((wallet) => wallet.address);
        return ctx.json(await readChartTrades(database(), query, addresses, context(ctx)));
      },
    ),
    FOLLOWING: kit.route(
      { name: SOCIAL_HOME_FOLLOWING_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
      async (ctx) => {
        const body = await readFollowingRequest(ctx.request);
        const accountId = ctx.account!.account_id;
        const params = new URL(ctx.request.url).searchParams;
        const ctxRead = { ...context(ctx), ...(body.mode === "coins" && marketOptions(params)) };
        const answer = await ctx.transaction(
          (social) => readHomeFollowing(social, accountId, body, ctxRead),
          { label: "social.home_following" },
        );
        return ctx.json(answer);
      },
    ),
  });
}

export type SocialHomeRoutes = ReturnType<typeof createSocialHomeRoutes>;

/**
 * Spend the same ten-second freshness budget at origin and edge, never twice.
 * `fresh`: an answer its owner can withdraw is never served stale either.
 */
export async function cachedResponse<T>(
  ctx: SocialRequestContext,
  cache: ReadCache<T> | undefined,
  key: string,
  load: ReadLoad<T>,
  options: Readonly<{ fresh?: boolean; now?: () => number; project?: (value: T) => unknown }> = {},
): Promise<Response> {
  let ageMs = 0;
  let readAtMs = options.now?.() ?? 0;
  const value = cache
    ? await cache.read(key, load, (age) => { ageMs = age; })
    : await load((ms) => { readAtMs = Math.min(readAtMs, ms); });
  if (!cache && options.now) ageMs = Math.max(0, options.now() - readAtMs);
  const response = ctx.json(options.project ? options.project(value) : value);
  if ((cache || options.now) && response.headers.get("cache-control")?.startsWith("public,")) {
    const remaining = Math.max(0, Math.floor(10 - ageMs / 1000));
    const stale = options.fresh ? "" : ", stale-while-revalidate=20";
    response.headers.set("cache-control", remaining > 0 ? `public, s-maxage=${remaining}${stale}` : "no-store");
  }
  return response;
}

function listedResults(trader: ListedTrader | null): HomeTraderResults {
  if (!trader) throw new SocialRouteError("not_found");
  return trader.results;
}

/** The app Home as a URL asked for it: `dex_swaps` only with `dex_swaps=1`, and the splits only with `dex_sides=1` too. */
function appHomeView(value: AppHome, { dexSwaps, dexSides }: Readonly<{ dexSwaps: boolean; dexSides: boolean }>): AppHome {
  if (dexSwaps && dexSides) return value;
  const view = (row: AppHomeCoin): AppHomeCoin => {
    const coin = { ...row, curve_trades: undefined };
    if (coin.dex_swaps === undefined) return coin;
    const { dex_swaps, ...rest } = coin;
    if (!dexSwaps) return rest;
    const { scope, count, market_checkpoint, to_ms } = dex_swaps;
    return { ...rest, dex_swaps: { scope, count, market_checkpoint, to_ms } };
  };
  const columns = { ...value.columns };
  for (const column of APP_HOME_COLUMNS) columns[column] = columns[column].map(view);
  return { ...value, columns, ...(value.promoted && { promoted: value.promoted.map(view) }) };
}
