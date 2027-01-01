import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { configuredRedis } from "@blast/core/lib/redis.ts";
import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { blastInfraFetch } from "@blast/core/modules/read-routing/blast-infra.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { boundedTransactionRead } from "@blast/server/modules/social/home/bounded-read.ts";
import { appPadHome } from "@blast/server/modules/launchpad-market/shared-runtime.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { sharedSocialRouteKit } from "@blast/server/modules/social/route-kit/shared-runtime.ts";

import { appPerpsMarkets } from "../app-orders/perps/runtime.ts";
import { readListedRows } from "./listed.ts";
import { createTrendingLists } from "./lists.ts";
import { createTrendingRoute } from "./route.ts";

const COINS_MS = 3_000;
/** A connection and its two statements end before another server would stop waiting for them and read too. */
const LISTED_STATEMENT_MS = 1_000;
const LISTED_START_MS = 500;
/** A hundred coins without their lines are under 300 KB. */
const COINS_BYTES = 1_024 * 1_024;

async function readCoins(path: string, timeoutMs = COINS_MS): Promise<string> {
  const { infra } = runtimeConfig();
  const response = await blastInfraFetch({ infra })(new URL(path, infra.origin), { cache: "no-store", headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`The coin list answered ${response.status}.`);
  }
  const text = await readBoundedText(response, COINS_BYTES);
  if (text === null) throw new RangeError("The coin list is too large.");
  return text;
}

function lists() {
  return processSingleton("social.app-trending-lists", () => {
    const redis = configuredRedis("cache");
    const { publicReadNamespaces, subjectPepper, appTrendingFirst } = runtimeConfig();
    const store = redis && publicReadNamespaces ? { redis, namespace: publicReadNamespaces.social } : null;
    // A read-only view of the market namespace. Only the Home publisher schedules market reads.
    const readHome = store ? appPadHome().trendingCoins : undefined;
    return createTrendingLists({ readHome, firstTypes: appTrendingFirst, readCoins, readListed: () => boundedTransactionRead(replicaPool, "social.app-trending-listed")(LISTED_STATEMENT_MS, (database) => readListedRows(database, Date.now(), appTrendingFirst), AbortSignal.timeout(LISTED_START_MS)), perps: appPerpsMarkets, store, signingKey: subjectPepper, shared: publicReadCache("social") });
  });
}

export const keepAppTrendingReady = () => lists().keepReady();
export const readLargeCoins = () => lists().largeCoins();

export const appTrendingRoute = () => processSingleton("social.app-trending", () => createTrendingRoute({ kit: sharedSocialRouteKit(), lists }));
