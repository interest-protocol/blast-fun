import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { marketVisibility } from "./visibility.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { blastInfraFetch } from "@blast/core/modules/read-routing/blast-infra.ts";
import type { MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { cachedMarketUpstream } from "@blast/server/modules/launchpad-market/public-cache.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";

const visible = marketVisibility(() => autocommitReader(replicaPool(), "social"));

/** This server's blast-infra (`RuntimeConfig.infra`): its origin and the fetch that carries its key. */
export function marketUpstream(): MarketUpstream {
  const { infra, appCoinReadMs } = runtimeConfig();
  return { ...cachedMarketUpstream({ origin: infra.origin, fetch: blastInfraFetch({ infra }) }, publicReadCache("market")), visible, coinReadMs: appCoinReadMs };
}
