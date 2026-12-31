import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { boundedRankings, rankingSlots } from "./pad-rankings.ts";
import { marketVisibility } from "./visibility.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { blastInfraFetch } from "@blast/core/modules/read-routing/blast-infra.ts";
import type { MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { cachedMarketUpstream } from "@blast/server/modules/launchpad-market/public-cache.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { configuredRedis } from "@blast/core/lib/redis.ts";
import { createPadHome, PAD_HOME_PAGE_BYTES, type PadHomeRead } from "./pad-home.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";

const visible = marketVisibility(() => autocommitReader(replicaPool(), "social"));

/** This server's blast-infra (`RuntimeConfig.infra`): its origin and the fetch that carries its key. */
export function marketUpstream(): MarketUpstream {
  const { infra, padRankingConcurrency } = runtimeConfig();
  const fetch = boundedRankings(blastInfraFetch({ infra }), processSingleton("market.pad-rankings", () => rankingSlots(padRankingConcurrency)));
  return { ...cachedMarketUpstream({ origin: infra.origin, fetch }, publicReadCache("market")), visible };
}

const PAD_HOME_LIST_TIMEOUT_MS = 3_000;
class PadHomeListError extends Error {
  override readonly name: string;
  constructor(status: number | "too_large") {
    super(`The list answered ${status}.`);
    this.name = `PadHomeList_${status}`;
  }
}
/** One list for the app's first screen, straight from blast-infra: these pages are kept with the time they were asked. */
const readPadHomeList: PadHomeRead = async (path, timeoutMs = PAD_HOME_LIST_TIMEOUT_MS) => {
  const { infra } = runtimeConfig();
  const response = await blastInfraFetch({ infra })(new URL(path, infra.origin), { cache: "no-store", headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new PadHomeListError(response.status);
  }
  const text = await readBoundedText(response, PAD_HOME_PAGE_BYTES);
  if (text === null) throw new PadHomeListError("too_large");
  return text;
};
/** The app's first screen (`pad-home.ts`), under the market cache's own name: that one names the deployment and its blast-infra. */
export function appPadHome() {
  const { publicReadNamespaces, subjectPepper } = runtimeConfig();
  const redis = configuredRedis("cache");
  return createPadHome({ store: redis && publicReadNamespaces ? { redis, namespace: publicReadNamespaces.market, trendingNamespace: publicReadNamespaces.social, signingKey: subjectPepper } : null, read: readPadHomeList });
}
