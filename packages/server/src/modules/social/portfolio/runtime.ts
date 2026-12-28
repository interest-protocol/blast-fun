
import { primaryPool, replicaPool } from "@blast/core/modules/database/pool.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { sharedSocialRouteKit, socialAccounts } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { createSocialPortfolioRoute } from "@blast/server/modules/social/portfolio/route.ts";

/**
 * What a person has (the account's wallets, `chain_read_v1` prices and
 * positions, attribution totals) is read from the primary pool
 * (`primaryPool`), never the replica: an owner sees what they just did.
 */
export function socialPortfolioDatabase(): ReadableDatabase {
  return autocommitReader(primaryPool(), "social", { label: "social.portfolio", prepare: true });
}

/** Prices of a day ago are the same for everybody, so the replica reads them. */
function socialPortfolioPrices(startBefore: AbortSignal): ReadableDatabase {
  return autocommitReader(replicaPool(), "social", { label: "social.portfolio-prices", prepare: true, startBefore });
}

/** The process's `GET /api/social/me/portfolio` handler over the shared social kit. */
export function socialPortfolioRoute(): ReturnType<typeof createSocialPortfolioRoute> {
  return processSingleton("social.portfolio-route", () =>
    createSocialPortfolioRoute({
      kit: sharedSocialRouteKit(),
      wallets: socialAccounts(),
      activeWallet: blastWalletOf,
      database: socialPortfolioDatabase,
      prices: socialPortfolioPrices,
      includeUtilityVestings: true,
    }));
}
