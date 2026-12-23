import { parseAppHomeRequest } from "@blast/server/modules/social/home/app-home-request.ts";
import { SMART_MONEY_PATH, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { parseSmartMoney, readSmartMoney } from "./smart-money.ts";
import { TRADE_TRADER_ROUTE, TRADER_PROFILES_PATH, parseTradeTraderRequest, parseTraderProfilesRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { readSellReturns } from "./sell-returns.ts";
import { type TradeTraderResult, TAPE_TRADE_KINDS, readTradeTrader, readTraderProfiles } from "./trader-profiles.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import type { PresaleTermsReader } from "@blast/core/modules/presale/terms/index.ts";
import type { SocialConfig } from "@blast/core/modules/social/contracts/config.ts";
import { promotedSpotsRead } from "@blast/server/config/runtime-config.ts";
import { z } from "zod";
import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRequestContext, SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

import {
  SOCIAL_HOME_TRADERS_ROUTE,
  SOCIAL_HOME_ACTIVITY_STREAM_ROUTE,
  HOME_CURVE_PARAM,
  HOME_PRESALES_PARAM,
  isTrendingSort,
  HOME_DEX_SWAPS_PARAM,
  HOME_DEX_SIDES_PARAM,
  HOME_DEX_HOUR_PARAM,
  HOME_TRADER_STATS_PARAM,
  HOME_LIVE_METRICS_PARAM,
  HOME_PAST_LINE_PARAM,
  HOME_DEX_VOLUME_PARAM,
  HOME_MOBILE_MARKET_PARAM,
  HOME_RECENT_BUYS_PARAM,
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
import { APP_HOME_COLUMNS, APP_HOME_ROUTE, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { SOCIAL_FEED_TRADE_KINDS } from "@blast/core/modules/social/contracts/feed.ts";
import { isTradingVisible } from "@blast/core/lib/social-flag.ts";
import { appHomeFilterParams, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { appHomeBaseReads, readAppHome } from "@blast/server/modules/social/home/app-home.ts";
import { canPlacePromotions, homeDiscoverBaseKey, parseHolderLimit, parseHomeCoinsWindow, parsePresaleIds, readHomeCoinsByIds, readHomeDiscover, readHomeDiscoverBase, type HomeBaseStage, type HomeDiscoverBase, type HomeReadContext } from "@blast/server/modules/social/home/coins.ts";
import { parseDiscussionQuery, readHomeDiscussion } from "@blast/server/modules/social/home/discussion.ts";
import { readHomeFollowing } from "@blast/server/modules/social/home/following.ts";
import { readFollowingRequest } from "@blast/server/modules/social/home/following-request.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { READ_STEP_SAMPLE_RATE, readStep } from "@blast/server/modules/social/read-steps.ts";
import { SHARED_READ_TTL_MS, sharedLoad, type ReadCache, type ReadLoad, type SharedPublicRead } from "@blast/server/modules/social/read-cache.ts";
import type { HomeCoinsPage, HomeCoinsByIds, HomeActivityStreamPage, HomeThreadPage } from "@blast/core/modules/social/contracts/home.ts";
import { parseTradersQuery, readHomeTraders, type TraderLedger } from "@blast/server/modules/social/home/traders.ts";
import { parseHomeQuery } from "@blast/server/modules/social/home/rank.ts";
import { parseThreadQuery, readHomeThread } from "@blast/server/modules/social/home/thread.ts";
import { parseActivityStreamQuery, readHomeActivityStream } from "./activity-stream.ts";
import {
  SOCIAL_HOME_HOLDERS_ROUTE,
  SOCIAL_HOME_MARKET_ROUTE,
  SOCIAL_HOME_MY_TRADES_ROUTE,
  SOCIAL_HOME_TRADES_ROUTE,
  type HomeChartTradesPage,
  type HomeCoinMarket,
  type HomeHoldersPage,
} from "@blast/core/modules/social/contracts/coin-market.ts";
import { parseChartTradesQuery, readChartTrades } from "@blast/server/modules/social/home/chart-trades.ts";
import { parseAfterRank, parseCoinInsights, parseHolderWallet, parseHoldersAverageBuy, parseHoldersExits, parseHoldersLimit, parseHoldersWhy, readHomeHolders } from "@blast/server/modules/social/home/holders.ts";
import { parseMarketCoin, readHomeMarket } from "@blast/server/modules/social/home/market.ts";
import type { HolderHealthHold } from "@blast/server/modules/social/home/trader-stats.ts";

export type SocialHomeRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The read replica in production (`socialFeedDatabase`). Resolved per request. */
  database: () => ReadableDatabase;
  /** The primary (`socialPortfolioDatabase`), for the traders' indexed wallet history alongside account visibility. */
  ledgerDatabase: () => ReadableDatabase;
  /** The accounts' wallets with their kinds (`socialAccounts`), as the profile's P&L reads them. */
  wallets: SocialAccountWalletLister;
  /** The tuning values of the item mapper (`getSocialConfig`), for the discussion view. */
  config: () => Promise<SocialConfig>;
  /** The sales' terms (`createPresaleTermsReader`), for FDV; null when the projection is not configured. */
  terms: PresaleTermsReader | null;
  trackedPoolMarket?: HomeReadContext["trackedPoolMarket"];
  trackedPoolLaunches?: HomeReadContext["trackedPoolLaunches"];
  /** The replica in a short transaction with a statement timeout, for Discover's optional hour count; without it the count is skipped. */
  boundedRead?: HomeReadContext["boundedRead"];
  now?: () => number;
  /** The fleet-wide tier for Discover pages (`publicReadCache("social")`); without it each process reads its own. */
  shared?: SharedPublicRead;
  caches?: Readonly<{
    discover?: ReadCache<HomeCoinsPage>;
    /** Never serve a stale Trending page across a paid order boundary. */
    paidDiscover?: ReadCache<HomeCoinsPage>;
    /** One window read shared by every sort, filter and page of that window. */
    discoverBase?: ReadCache<HomeDiscoverBase>;
    /** The app Home's answer per window. */
    appHome?: ReadCache<AppHome>;
    appHomeFiltered?: ReadCache<AppHome>;
    coins?: ReadCache<HomeCoinsByIds>;
    portfolios?: TraderLedger["cache"];
    activity?: ReadCache<HomeActivityStreamPage>;
    thread?: ReadCache<HomeThreadPage>;
    market?: ReadCache<HomeCoinMarket>;
    holders?: ReadCache<HomeHoldersPage>;
    smartMoney?: ReadCache<SmartMoneyPage>;
    /** Who made one fill, by its cursor: the live tape asks for the same one from every tab at once. */
    tradeTrader?: ReadCache<TradeTraderResult>;
    trades?: ReadCache<HomeChartTradesPage>;
    /** Each coin's last good holder health, for a Discover page whose read misses its budget. */
    holderHealth?: HolderHealthHold;
  }>;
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
  const context = (ctx: SocialRequestContext) => ({ nowMs: now(), hiddenKinds: ctx.hiddenKinds, terms, trackedPoolLaunches });
  const wantsMobileMarket = (params: URLSearchParams) => params.get(HOME_MOBILE_MARKET_PARAM) === "1";
  const marketOptions = (params: URLSearchParams) => ({
    includeMobileMarket: wantsMobileMarket(params),
    includeLiveInputs: wantsMobileMarket(params) && params.get("live_inputs") === "1",
    includeRollingChange: wantsMobileMarket(params) && params.get(HOME_ROLLING_CHANGE_PARAM) === "1",
    includeDexVolume: params.get(HOME_DEX_VOLUME_PARAM) === "1",
    includeCurve: params.get(HOME_CURVE_PARAM) === "1",
  });
  /**
   * Trending's row figures, opt-in by parameter: physical swaps with their trade sides, a day read's hour,
   * the live metrics and the trader stats. Discover and the by-ids read take the same set, so a coin read
   * by id shows the figures its Trending row does. `key` holds only the flags that are on.
   */
  const detailOptions = (params: URLSearchParams, window: HomeTrendingWindow, market: ReturnType<typeof marketOptions>) => {
    const includeDexSwaps = params.get(HOME_DEX_SWAPS_PARAM) === "1";
    const includeDexSides = includeDexSwaps && params.get(HOME_DEX_SIDES_PARAM) === "1";
    // Only a day read counts the hour, so only a day read keys on it.
    const includeDexHour = includeDexSwaps && window === "24h" && params.get(HOME_DEX_HOUR_PARAM) === "1";
    const includeLiveMetrics = params.get(HOME_LIVE_METRICS_PARAM) === "1";
    const includeTraderStats = params.get(HOME_TRADER_STATS_PARAM) === "1";
    const includePastLine = params.get(HOME_PAST_LINE_PARAM) === "1";
    return {
      options: {
        includeDexVolume: market.includeDexVolume || includeDexSwaps, includeDexSwaps, includeDexSides, includeDexHour, includeLiveMetrics, includeTraderStats, includePastLine,
        boundedRead: includeDexHour || includeTraderStats ? dependencies.boundedRead : undefined,
        holderHealth: includeTraderStats ? dependencies.caches?.holderHealth : undefined,
      },
      key: ([
        [true, includeDexSwaps], [HOME_DEX_SIDES_PARAM, includeDexSides], [HOME_DEX_HOUR_PARAM, includeDexHour],
        [HOME_LIVE_METRICS_PARAM, includeLiveMetrics], [HOME_TRADER_STATS_PARAM, includeTraderStats], [HOME_PAST_LINE_PARAM, includePastLine],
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
    if (!caches?.discoverBase) return loadBase(readAt);
    let built = false;
    const value = await caches.discoverBase.read(homeDiscoverBaseKey(window, stage, ctxRead), (baseReadAt) => {
      built = true;
      return loadBase(baseReadAt);
    }, (_, baseReadAt) => readAt(baseReadAt));
    // A window already in flight also counts as reused.
    observeMetric("social.home_discover_base", { window, outcome: built ? "built" : "reused" }, { sampleRate: READ_STEP_SAMPLE_RATE });
    return value;
  };
  /**
   * The app Home (`contracts/app-home.ts`): three bases of the window (New,
   * the app's Graduating, the whole list), cached like Discover's, and one
   * answer per window and visibility for the fleet. New has a separate cache
   * from Discover, whose age and progress rules differ.
   */
  const appHome = (window: HomeWindow, hiddenKinds: HomeReadContext["hiddenKinds"], {
    includeLiveMetrics = false, includeDexSides = false,
  }: Pick<HomeReadContext, "includeLiveMetrics" | "includeDexSides"> = {}, filters: AppHomeFilters = {}): readonly [string, ReadLoad<AppHome>] => {
    const ctxRead: HomeReadContext = {
      nowMs: now(), hiddenKinds, terms, trackedPoolLaunches, trackedPoolMarket,
      includeMobileMarket: true, includeLiveInputs: true, includeRollingChange: true, includeDexVolume: true, includeDexSwaps: true, includeCurve: true,
      includeRecentBuys: true, includeRecentBuyUsd: true, includePresales: false, includeLiveMetrics, includeDexSides,
    };
    const load: ReadLoad<AppHome> = async (readAt) => {
      const db = database();
      const reads = appHomeBaseReads(ctxRead, filters);
      const [fresh, graduating, all] = await Promise.all([
        discoverBase(db, window, ...reads.new, readAt),
        discoverBase(db, window, ...reads.graduating, readAt),
        discoverBase(db, window, ...reads.all, readAt),
      ]);
      return readAppHome({ replica: db, primary: ledgerDatabase() }, window, ctxRead, { new: fresh, graduating, all }, filters);
    };
    const filterKey = appHomeFilterParams(filters).toString();
    const key = JSON.stringify([window, hiddenKinds, ...(includeLiveMetrics ? [HOME_LIVE_METRICS_PARAM] : []),
      ...(includeDexSides ? [HOME_DEX_SIDES_PARAM] : []), ...(filterKey ? [filterKey] : [])]);
    return [key, sharedLoad(dependencies.shared, `app.home:v4:${key}`, load, now)];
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
      const ctxRead = {
        ...context(ctx), ...market, ...details.options,
        trackedPoolMarket, includeRecentBuys: recentBuys === "1" || includeRecentBuyUsd, includeRecentBuyUsd, includePresales,
        // Only where the deployment says the table is on the database this
        // service reads: Home reads the replica, not the primary our own
        // migrations run on (`BLAST_PROMOTED_SPOTS_READ`).
        includePromoted: promotedSpotsRead(),
      };
      const { shared, caches } = dependencies;
      // Every window, including legacy requests, can carry a paid placement.
      const paidDiscover = ctxRead.includePromoted && canPlacePromotions(query);
      const load: ReadLoad<HomeCoinsPage> = (readAt) => {
        const db = database();
        return readHomeDiscover(db, query, ctxRead, async () => {
          const base = await discoverBase(db, query.window, query.stage, ctxRead, readAt);
          // Share the ordinary base, but shorten this answer's remaining ten-second
          // budget at every cache tier. A later page also depends on the paid seats.
          if (paidDiscover) {
            for (const order of base.promoted) {
              if (order.startedAtMs <= ctxRead.nowMs && ctxRead.nowMs < order.endsAtMs) {
                readAt(Math.min(ctxRead.nowMs, order.endsAtMs - SHARED_READ_TTL_MS));
              }
            }
          }
          return base;
        });
      };
      const key = JSON.stringify([query, ctxRead.hiddenKinds, ctxRead.includeMobileMarket, ctxRead.includeLiveInputs, ctxRead.includeRollingChange, ctxRead.includeDexVolume, ctxRead.includeCurve, ctxRead.includeRecentBuys, ctxRead.includeRecentBuyUsd, ctxRead.includePresales, ctxRead.includePromoted, ...details.key]);
      const cache = paidDiscover ? caches?.paidDiscover : caches?.discover;
      // Older shared responses did not expire with the order.
      const sharedKey = paidDiscover ? `home.discover:paid:v3:${key}` : `home.discover:v2:${key}`;
      return cachedResponse(ctx, cache, key, sharedLoad(shared, sharedKey, load, now), { now, fresh: paidDiscover });
    }),
    /**
     * The app Home (`contracts/app-home.ts`): three bases of the window (New,
     * the app's Graduating, the whole list), cached like Discover's, and one
     * answer per window and visibility for the fleet. The flags match the web
     * Discover's, so a 1h or 24h New base is shared with it.
     */
    APP_HOME: kit.route({ name: APP_HOME_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const { window, filters } = parseAppHomeRequest(params);
      const [key, load] = appHome(window, ctx.hiddenKinds, {
        includeLiveMetrics: params.has(HOME_LIVE_METRICS_PARAM),
        includeDexSides: params.has(HOME_DEX_SIDES_PARAM),
      }, filters);
      const cache = Object.keys(filters).length ? dependencies.caches?.appHomeFiltered : dependencies.caches?.appHome;
      return cachedResponse(ctx, cache, key, load, {
        now,
        project: params.has(HOME_DEX_SWAPS_PARAM) ? undefined : withoutDexSwaps,
      });
    }),
    /**
     * The same answer outside a request, as any visitor gets it (trades hidden by the same flag as
     * the route's). The lane publisher uses the same enriched snapshot as the current browser,
     * including indexed holder observations for coins that have not emitted a pool update.
     */
    readAppHome(window: HomeWindow): Promise<AppHome> {
      const [key, load] = appHome(window, isTradingVisible() ? [] : SOCIAL_FEED_TRADE_KINDS, { includeLiveMetrics: true });
      const cache = dependencies.caches?.appHome;
      return cache ? cache.read(key, load) : load(() => {});
    },
    COINS: kit.route({ name: SOCIAL_HOME_COINS_ROUTE, ...publicRead }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const ids = parsePresaleIds(params);
      const window = parseHomeCoinsWindow(params);
      const holderLimit = parseHolderLimit(params, ids.length);
      const market = marketOptions(params);
      const details = detailOptions(params, window, market);
      const ctxRead = { ...context(ctx), holderLimit, ...market, ...details.options, trackedPoolMarket };
      const load = () => readHomeCoinsByIds(database(), ids, window, ctxRead);
      const key = [ids, window, ctxRead.hiddenKinds, ctxRead.includeMobileMarket, ctxRead.includeLiveInputs, ctxRead.includeRollingChange, ctxRead.includeDexVolume, ctxRead.includeCurve, ...(holderLimit === HOME_TOP_HOLDERS ? [] : [holderLimit]), ...details.key];
      return cachedResponse(ctx, dependencies.caches?.coins, JSON.stringify(key), load);
    }),
    TRADERS: kit.route({ name: SOCIAL_HOME_TRADERS_ROUTE, ...publicRead, cache: "public-fresh" }, async (ctx) => {
      const { window, ...query } = parseTradersQuery(new URL(ctx.request.url).searchParams);
      return ctx.json(await readHomeTraders(database(), window, { ...context(ctx), portfolios: { db: ledgerDatabase(), wallets, cache: dependencies.caches?.portfolios } }, query));
    }),
    ACTIVITY_STREAM: kit.route({ name: SOCIAL_HOME_ACTIVITY_STREAM_ROUTE, ...publicRead }, async (ctx) => {
      const query = parseActivityStreamQuery(new URL(ctx.request.url).searchParams);
      const ctxRead = context(ctx);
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
      const ctxRead = { ...context(ctx), returns };
      return cachedResponse(ctx, dependencies.caches?.market, JSON.stringify([coin, ctxRead.hiddenKinds, returns]), () => readHomeMarket(database(), coin, ctxRead));
    }),
    // A holder's P&L shows only while its owner shares the portfolio: never served stale, as Home's traders are not.
    HOLDERS: kit.route({ name: SOCIAL_HOME_HOLDERS_ROUTE, ...publicRead, cache: "public-fresh" }, async (ctx) => {
      const params = new URL(ctx.request.url).searchParams;
      const coin = parseMarketCoin(params);
      const limit = parseHoldersLimit(params);
      const ctxRead = { ...context(ctx), trackedPoolMarket, afterRank: parseAfterRank(params), exits: parseHoldersExits(params), why: parseHoldersWhy(params), averageBuy: parseHoldersAverageBuy(params), holderWallet: parseHolderWallet(params), insights: parseCoinInsights(params), boundedRead: dependencies.boundedRead };
      const day = ctxRead.insights ? Math.floor(ctxRead.nowMs / 86_400_000) : null;
      const key = JSON.stringify([coin, limit, ctxRead.afterRank, ctxRead.hiddenKinds, ctxRead.exits, ctxRead.why, ctxRead.averageBuy, ctxRead.holderWallet, day]);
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
      const query = parseSmartMoney(new URL(ctx.request.url).searchParams);
      if (ctx.hiddenKinds.some((kind) => TAPE_TRADE_KINDS.has(kind))) throw new SocialRouteError("not_found");
      const key = JSON.stringify(query);
      const read = async () => {
        const started = now();
        const result = await readSmartMoney(database(), ledgerDatabase(), query);
        return query.mode === "wallet" && !query.before ? { ...result, reuseUntilMs: started + SHARED_READ_TTL_MS } : result;
      };
      // Share only the hot, public first pages. Keep the original read time so
      // the edge, process and Redis never stack their privacy windows.
      const hot = query.mode === "leaderboard" || (query.mode === "wallet" && !query.before);
      const load = hot ? sharedLoad(dependencies.shared, `home.smartMoney:v1:${key}`, read, now) : read;
      return cachedResponse(ctx, dependencies.caches?.smartMoney, key, load, { fresh: true, now });
    }),
    TRADER_PROFILES: kit.route({ name: `GET ${TRADER_PROFILES_PATH}`, auth: "none", bucket: "social_read", cache: "private" }, async (ctx) => {
      const traders = parseTraderProfilesRequest(new URL(ctx.request.url), now());
      if (!traders) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "traders" } });
      const db = database();
      const profiles = readTraderProfiles(db, traders);
      if (!traders.some((trader) => trader.position)) return ctx.json(await profiles);
      const [people, sellReturns] = await Promise.all([
        profiles,
        ctx.hiddenKinds.includes("trade_sell") ? {} : readSellReturns(db, traders),
      ]);
      return ctx.json({ profiles: people, sellReturns });
    }),
    // One trade, one URL: the live tape asks from every tab at once, so the answer is shared for 10 s
    // at the edge and the origin reads a fill once. The trade carries its own actor and time, so no
    // wallet address rides in the path (`contracts/trader-profiles.ts`).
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
function withoutDexSwaps(value: AppHome): AppHome {
  const columns = { ...value.columns };
  for (const column of APP_HOME_COLUMNS) {
    columns[column] = columns[column].map((coin) => {
      const { dex_swaps, dex_swaps_1h, curve_trades, ...legacy } = coin;
      return dex_swaps === undefined && dex_swaps_1h === undefined && curve_trades === undefined ? coin : legacy;
    });
  }
  return { ...value, columns };
}

async function cachedResponse<T>(
  ctx: SocialRequestContext,
  cache: ReadCache<T> | undefined,
  key: string,
  load: ReadLoad<T>,
  options: Readonly<{ fresh?: boolean; now?: () => number; project?: (value: T) => T }> = {},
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
