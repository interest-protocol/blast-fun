import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SOCIAL_FOLLOWING_WALLETS_ROUTE } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

import { readFollowingWallets } from "./read.ts";

export type SocialBuyAlertRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary in production: a follow just written counts. Resolved per request. */
  primary: () => ReadableDatabase;
}>;

/**
 * The tape-name routes (contract in `contracts/buy-alerts.ts`): the caller's followed wallets, and
 * the people behind them. Everybody else the tape shows is named one wallet at a time, by the public
 * read in `social/home/route.ts` (`TRADER_PROFILE`), whose answer the edge shares between tabs.
 */
export function createSocialBuyAlertRoutes(dependencies: SocialBuyAlertRouteDependencies) {
  const { kit, primary } = dependencies;
  return Object.freeze({
    wallets: Object.freeze({
      GET: kit.route(
        { name: SOCIAL_FOLLOWING_WALLETS_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
        async (context) => context.json(await readFollowingWallets(primary(), context.account!.account_id)),
      ),
    }),
  });
}
