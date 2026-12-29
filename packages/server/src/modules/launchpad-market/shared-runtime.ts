import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { marketVisibility } from "./visibility.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { blastInfraFetch } from "@blast/core/modules/read-routing/blast-infra.ts";
import type { MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { cachedMarketUpstream, OPEN_COIN_READS } from "@blast/server/modules/launchpad-market/public-cache.ts";
import { readPlaces } from "@blast/server/modules/launchpad-market/read-places.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";

const visible = marketVisibility(() => autocommitReader(replicaPool(), "social"));

const openCoins = readPlaces(OPEN_COIN_READS);

/** This server's blast-infra (`RuntimeConfig.infra`): its origin and the fetch that carries its key. */
export function marketUpstream(): MarketUpstream {
  const { infra, appReadMs } = runtimeConfig();
  return { ...cachedMarketUpstream({ origin: infra.origin, fetch: blastInfraFetch({ infra }) }, publicReadCache("market"), openCoins), visible, appReadMs };
}
