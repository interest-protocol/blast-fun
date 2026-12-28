import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";

import { withinBudget } from "../app-orders/perps/venue-limits.ts";
import { sharedSocialRouteKit, socialAccounts, socialMainnetClient } from "../route-kit/shared-runtime.ts";
import { createOrderLists } from "./aftermath.ts";
import { createOrderCoins } from "./coins.ts";
import { createStandingOrdersRoute } from "./route.ts";

/** Longer than anybody waits, so that a slow answer is there for the next one who asks. */
const LIST_TIMEOUT_MS = 6_000;
/** For each process. Aftermath counts all requests of our servers together. */
const BUDGET = { venue: "aftermath_orders", most: 100, windowMs: 10_000 } as const;
const CHAIN_TIMEOUT_MS = 2_000;

export function standingOrdersRoute(): ReturnType<typeof createStandingOrdersRoute> {
  return processSingleton("social.standing-orders", () => createStandingOrdersRoute({
    kit: sharedSocialRouteKit(),
    wallets: { wallets: (accountId) => socialAccounts().walletsWithApps(accountId) },
    lists: createOrderLists(withinBudget(boundedFetch(LIST_TIMEOUT_MS), BUDGET)),
    coins: createOrderCoins({
      database: () => autocommitReader(replicaPool(), "social", { label: "social.standing-orders.coins", prepare: true }),
      async onChain(coinType) {
        const { coinMetadata } = await socialMainnetClient("social.standing-orders.sui").core.getCoinMetadata({ coinType, signal: AbortSignal.timeout(CHAIN_TIMEOUT_MS) });
        return coinMetadata && { symbol: coinMetadata.symbol || null, decimals: coinMetadata.decimals };
      },
    }),
  }));
}
