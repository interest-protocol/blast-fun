import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { findBlockedTerm } from "@blast/core/modules/social/config/reader.ts";
import type { CoinThesesPage, ThesisFeed } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { readTrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { socialFeedDatabase, socialFeedPool } from "@blast/server/modules/social/feed/runtime.ts";
import { HOME_PAGE_READ_TTL_MS } from "@blast/server/modules/social/home/runtime.ts";
import { socialPortfolioDatabase } from "@blast/server/modules/social/portfolio/runtime.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { sharedSocialRouteKit, socialAccounts } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { padReader } from "../pads/runtime.ts";
import { createThesisProfits } from "./holding.ts";
import { createSocialCoinThesesRoutes } from "./route.ts";

/**
 * The process's theses routes: the list (its authors' wallets included) and the eligibility read on the replica, a
 * post on the primary; the caller's own wallets for the gate come from the primary. The list keeps each coin,
 * author and cursor's page as long as the edge does (10 s), bounded by the cache's size and the `social_read`
 * bucket.
 */
export function socialCoinThesesRoutes(): ReturnType<typeof createSocialCoinThesesRoutes> {
  return processSingleton("social.coin-theses-routes", () => createSocialCoinThesesRoutes({
    kit: sharedSocialRouteKit(),
    database: socialFeedDatabase,
    primary: socialPortfolioDatabase,
    wallets: socialAccounts(),
    authorWallets: new PostgresSocialAccounts(socialFeedPool),
    findBlockedTerm,
    trackedPoolMarket: readTrackedPoolMarket,
    profits: createThesisProfits((coin, wallets) => padReader().profits(coin, wallets)),
    perCoinHour: runtimeConfig().coinThesesPerCoinHour,
    cache: createReadCache<CoinThesesPage>(HOME_PAGE_READ_TTL_MS, 256),
    feedCache: createReadCache<ThesisFeed>(HOME_PAGE_READ_TTL_MS, 256),
  }));
}
