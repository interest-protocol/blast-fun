import { createWalletTradesRoute } from "./wallet-trades.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { socialPortfolioDatabase } from "@blast/server/modules/social/portfolio/runtime.ts";
import { socialPublicPortfolioDatabase } from "@blast/server/modules/social/portfolio/public-runtime.ts";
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
    }));
}

export function socialWalletTradesRoute(): ReturnType<typeof createWalletTradesRoute> {
  return processSingleton("social.wallet-trades-route", () =>
    createWalletTradesRoute(sharedSocialRouteKit(), socialPublicPortfolioDatabase));
}
