import type { RecentBuys } from "./activity-stream.ts";
import type { MarketSnapshot } from "./market-batch.ts";
import type { SmartMoneyPage, SmartMoneySale } from "@blast/core/modules/social/contracts/smart-money.ts";
import { optionalSource } from "../optional-source.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { createPresaleTermsReader, type PresaleTermsReader } from "@blast/core/modules/presale/terms/index.ts";
import { blastInfraFetch } from "@blast/core/modules/read-routing/blast-infra.ts";
import { getSocialConfig } from "@blast/core/modules/social/config/reader.ts";

import type { HomeActivityStreamPage, HomeCoinsByIds, HomeCoinsPage, HomeThreadPage } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeDiscoverBase } from "@blast/server/modules/social/home/coins.ts";
import type { TradeTraderResult } from "./trader-profiles.ts";
import { APP_HOME_LAUNCHES_WINDOW, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { readDiscoverRankSource } from "./discover-shadow.ts";
import { socialFeedDatabase, socialFeedPool } from "@blast/server/modules/social/feed/runtime.ts";
import { socialPortfolioDatabase } from "@blast/server/modules/social/portfolio/runtime.ts";
import { sharedSocialRouteKit, socialAccounts } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { createTraderPnlRefresher, type ListedTrader, type TraderPnlRefresher } from "@blast/server/modules/social/home/trader-pnl.ts";
import type { TraderSales } from "@blast/server/modules/social/home/trader-sales.ts";
import { boundedTransactionRead } from "@blast/server/modules/social/home/bounded-read.ts";
import { createSocialHomeRoutes } from "@blast/server/modules/social/home/route.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { createRefreshTurns } from "@blast/server/modules/social/refresh-turns.ts";
import { createPoolNetHold } from "@blast/server/modules/social/home/pool-sides.ts";
import { createHolderHealthHold } from "@blast/server/modules/social/home/trader-stats.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import type { TraderPortfolioRead } from "@blast/server/modules/social/home/traders.ts";
import { WEEK_TRADERS_STALE_MS, WEEK_TRADERS_TTL_MS, type WeekProfits } from "@blast/server/modules/social/home/week-traders.ts";
import type { HomeChartTradesPage, HomeCoinMarket, HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";
import { readTrackedPoolLaunches, readTrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";

/**
 * The process's Home routes: the public reads on the replica (like the
 * feed), the Following read on the primary through the kit. The sales'
 * terms (FDV) come from blast-infra's projection through the presale terms
 * reader (each request carrying blast-infra's key), which keeps a final split
 * in memory for an hour.
 */
export const readHomeTerms: PresaleTermsReader = (presaleId, signal) =>
  optionalSource("home_presale_terms", () => processSingleton("social.home-terms", () => {
    const { infra } = runtimeConfig();
    return createPresaleTermsReader({ origin: () => infra.origin, fetch: blastInfraFetch({ infra }), timeoutMs: 2_500, cacheMs: 3_600_000, maxEntries: 2_000 });
  })(presaleId, signal), null);

/**
 * Pin the rank, window bounds and covered-swap count to one cut on the public read replica. It reads every five seconds
 * what Trending's 24-hour list needs, so it leaves that for the API's processes and their requests need not read it again.
 */
export function readPublicHomeRank(signal: AbortSignal) {
  const snapshotMs = Date.now();
  return withTransaction(socialFeedPool(), (tx) => readDiscoverRankSource(tx.forModule("social"), {
    nowMs: Date.now(), hiddenKinds: [], terms: readHomeTerms,
    trackedPoolMarket: readTrackedPoolMarket, trackedPoolLaunches: readTrackedPoolLaunches,
  }, 1, { shared: publicReadCache("social"), now: Date.now, snapshotMs }), { isolationLevel: "REPEATABLE READ", label: "social.home.rank_24h", signal });
}

/** The board Launches shows, as a visitor reads it (`GET /api/app/home`), from the route's caches. */
export function readPublicAppHome() {
  return socialHomeRoutes().readAppHome(APP_HOME_LAUNCHES_WINDOW);
}

/**
 * The leaderboard's refresher (`trader-pnl.ts`): chain reads on the replica, the stored ranking and
 * who is listable on the primary, written as module `social`.
 */
export function traderPnlRefresher(): TraderPnlRefresher {
  return processSingleton("social.home.trader-pnl", () => createTraderPnlRefresher({
    replica: socialFeedDatabase,
    primary: socialPortfolioDatabase,
    write: (run) => withTransaction(primaryPool(), (tx) => run(tx.forModule("social")), { label: "social.home.trader_pnl" }),
    wallets: socialAccounts(),
    now: Date.now,
  }));
}

export function socialHomeRoutes(): ReturnType<typeof createSocialHomeRoutes> {
  return processSingleton("social.home-routes", () => createSocialHomeRoutes({
    kit: sharedSocialRouteKit(),
    database: socialFeedDatabase,
    ledgerDatabase: socialPortfolioDatabase,
    wallets: socialAccounts(),
    config: getSocialConfig,
    terms: readHomeTerms,
    trackedPoolMarket: readTrackedPoolMarket,
    trackedPoolLaunches: readTrackedPoolLaunches,
    boundedRead: boundedTransactionRead(socialFeedPool, "social.home.bounded_read"),
    shared: publicReadCache("social"),
    caches: homeReadCaches(),
    netFromSides: runtimeConfig().homeNetFromSides,
    filteredBuilds: runtimeConfig().homeFilteredBuilds,
    buildReads: runtimeConfig().homeBuildReads,
    traderCandidates: runtimeConfig().homeTraderCandidates,
    tradersInfraRank: runtimeConfig().homeTradersInfraRank,
  }));
}

/**
 * The page's reads are public and the same for everyone, so a process keeps
 * each answer for as long as the CDN keeps the route's (`s-maxage=10`): a
 * burst of page views shares one read per distinct view instead of each
 * scanning the window's activity rows again on the replica. In-flight reads
 * are shared too. A failed read is not kept. Bounded; the oldest entries go.
 * Discover and Recent buys also serve their last good page while it refreshes
 * (`HOME_DISCOVER_STALE_MS`).
 */
export const HOME_PAGE_READ_TTL_MS = 10_000;
/**
 * How much longer than its TTL a Discover page may be served while it
 * refreshes: the twenty seconds of stale revalidation public discovery already
 * permits (`docs/architecture/latency-and-capacity.md`), so no answer is older than 30 s.
 */
export const HOME_DISCOVER_STALE_MS = 20_000;
/** Ours: how long one app Home window may hold the others' refreshes back. Above a slow build (5 to 7 s with the replica pool full), so only a stuck one loses its turn. */
const APP_HOME_TURN_MS = 10_000;
function homeReadCaches() {
  return processSingleton("social.home-read-caches", () => ({
    recentBuys: createReadCache<RecentBuys>(HOME_PAGE_READ_TTL_MS, 8, Date.now, { ms: HOME_DISCOVER_STALE_MS, label: "social.home.recent-buys" }),
    activity: createReadCache<HomeActivityStreamPage>(HOME_PAGE_READ_TTL_MS, 64),
    thread: createReadCache<HomeThreadPage>(HOME_PAGE_READ_TTL_MS, 64),
    // Every Home tab reads this. Past ten seconds the last good page goes out
    // (no-store) while one load replaces it, so a slow or failed refresh
    // (57014 at the 2 s statement timeout) does not reach readers while that
    // page is under 30 s old. Sized for Trending's five windows (1m, 5m, 1h, 6h, 24h): 2.5 times the two it held.
    discover: createReadCache<HomeCoinsPage>(HOME_PAGE_READ_TTL_MS, 160, Date.now, { ms: HOME_DISCOVER_STALE_MS, label: "social.home.discover" }),
    // Each holds a whole window's rows. Discover: Trending's five windows times the few flag sets clients send, a Graduating and
    // a New set beside each (about 30). The app Home: four windows times its two bases (8, the one with presales shared with Discover), and the plain list when that one fails.
    discoverBase: createReadCache<HomeDiscoverBase>(HOME_PAGE_READ_TTL_MS, 64),
    // A filtered app Home's own base, about a thousand curves: one window × two visibilities. A new filter takes the last
    // one at once while one read replaces it; nothing reads it when nobody filters.
    fillingCurves: createReadCache<HomeDiscoverBase>(HOME_PAGE_READ_TTL_MS, 2, Date.now, { ms: HOME_DISCOVER_STALE_MS, label: "social.home.filling-curves" }),
    // The app Home: four windows × two visibilities × two metric views. Keep custom caps from evicting them.
    // Refreshes take turns: together, the last window's reads waited out `BUILD_READ_WAIT_MS` behind the others'.
    appHome: createReadCache<AppHome>(HOME_PAGE_READ_TTL_MS, 16, Date.now, { ms: HOME_DISCOVER_STALE_MS, label: "app.home", turns: createRefreshTurns(APP_HOME_TURN_MS) }),
    appHomeFiltered: createReadCache<AppHome>(HOME_PAGE_READ_TTL_MS, 64, Date.now, { ms: HOME_DISCOVER_STALE_MS, label: "app.home.filtered" }),
    coins: createReadCache<HomeCoinsByIds>(HOME_PAGE_READ_TTL_MS, 64),
    marketRows: createReadCache<MarketSnapshot>(HOME_PAGE_READ_TTL_MS, 512),
    // The leaderboard's accounting, shared across the fleet by `sharedLoad` so
    // one process's pass serves every instance. It keeps the page TTL
    // deliberately: a longer one would also hold a trader's unlinked wallet, a
    // stale price's dropped rank and a wallet change for that much longer, and
    // the compute it would save beyond the fleet-shared tier was measured in
    // cents a month. PR 313 has the figures as they stood.
    portfolios: createReadCache<ReadonlyMap<string, TraderPortfolioRead>>(HOME_PAGE_READ_TTL_MS, 64),
    market: createReadCache<HomeCoinMarket>(HOME_PAGE_READ_TTL_MS, 256),
    holders: createReadCache<HomeHoldersPage>(HOME_PAGE_READ_TTL_MS, 128),
    smartMoney: createReadCache<SmartMoneyPage>(HOME_PAGE_READ_TTL_MS, 128),
    saleReplay: createReadCache<SmartMoneySale>(HOME_PAGE_READ_TTL_MS, 128),
    weekProfits: createReadCache<WeekProfits>(WEEK_TRADERS_TTL_MS, 2, Date.now, { ms: WEEK_TRADERS_STALE_MS, label: "social.home.week-profits" }),
    traderResults: createReadCache<ListedTrader | null>(HOME_PAGE_READ_TTL_MS, 256),
    // Up to a hundred coins with fifty sales each, about a megabyte: fewer traders than their lists.
    traderSales: createReadCache<TraderSales>(HOME_PAGE_READ_TTL_MS, 64),
    // One entry per fill the tape has asked about lately. The TTL matches the edge's `s-maxage`, so a
    // name withdrawn by going private is gone from both tiers within the same window.
    tradeTrader: createReadCache<TradeTraderResult>(HOME_PAGE_READ_TTL_MS, 256),
    trades: createReadCache<HomeChartTradesPage>(HOME_PAGE_READ_TTL_MS, 256),
    // Each coin's last good Top 10 and Dev, served when Trending's holder health read misses its budget.
    holderHealth: createHolderHealthHold({ maxReads: runtimeConfig().homeHolderHealthReads }),
    // Each coin's last good net per window, served when Trending's pool sides read misses its budget.
    poolNets: createPoolNetHold({ maxReads: runtimeConfig().homePoolSidesReads }),
  }));
}
