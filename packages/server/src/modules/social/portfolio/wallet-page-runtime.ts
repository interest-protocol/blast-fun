import { createWalletMapRoute, walletMapReader } from "./wallet-map.ts";
import { createGroupActivityRoute } from "./group-activity.ts";
import { archiveReader, createRoutedTradesRoute } from "./routed-trades.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { createWalletTradesRoute } from "./wallet-trades.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { socialPortfolioDatabase } from "@blast/server/modules/social/portfolio/runtime.ts";
import { socialPublicPortfolioDatabase } from "@blast/server/modules/social/portfolio/public-runtime.ts";
import { publicReplayReader } from "@blast/server/modules/social/portfolio/public-replay.ts";
import { createSocialWalletPageRoute } from "@blast/server/modules/social/portfolio/wallet-page-route.ts";

/**
 * The process's `GET /api/social/wallets/{address}` handler: ownership on the primary, chain figures
 * on the replica, current balances on the mainnet fullnode (the coins sheet's client).
 */
export function socialWalletPageRoute(): ReturnType<typeof createSocialWalletPageRoute> {
  return processSingleton("social.wallet-page-route", () =>
    createSocialWalletPageRoute({
      kit: sharedSocialRouteKit(),
      identity: socialPortfolioDatabase,
      chain: socialPublicPortfolioDatabase,
      fullnode: () => socialMainnetClient("social.coins-fullnode").core,
      replay: publicReplayReader("wallet", socialPublicPortfolioDatabase, publicReadCache("social")),
    }));
}

export function socialWalletTradesRoute(): ReturnType<typeof createWalletTradesRoute> {
  return processSingleton("social.wallet-trades-route", () =>
    createWalletTradesRoute(sharedSocialRouteKit(), socialPublicPortfolioDatabase));
}

export function socialRoutedTradesRoute(): ReturnType<typeof createRoutedTradesRoute> {
  return processSingleton("social.routed-trades-route", () =>
    createRoutedTradesRoute(sharedSocialRouteKit(), archiveReader(runtimeConfig().routedTradeLimit), publicReadCache("social"), socialPublicPortfolioDatabase));
}

export function socialGroupActivityRoute(): ReturnType<typeof createGroupActivityRoute> {
  return processSingleton("social.group-activity-route", () =>
    createGroupActivityRoute(sharedSocialRouteKit(), socialPublicPortfolioDatabase));
}

export function socialWalletMapRoute() {
  return processSingleton("social.wallet-map-route", () =>
    createWalletMapRoute(sharedSocialRouteKit(),
      walletMapReader(socialMainnetClient("social.coins-fullnode").core, runtimeConfig().walletMapLimit),
      publicReadCache("social")));
}
