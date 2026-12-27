import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { readTrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import { socialFeedDatabase } from "../feed/runtime.ts";
import { HOME_PAGE_READ_TTL_MS } from "../home/runtime.ts";
import { padReader } from "../pads/runtime.ts";
import { socialPortfolioDatabase } from "../portfolio/runtime.ts";
import { createReadCache } from "../read-cache.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";
import type { SharedKnownBuys } from "./read.ts";
import { createKnownBuysRoute } from "./route.ts";

export function knownBuysRoute(): ReturnType<typeof createKnownBuysRoute> {
  return processSingleton("social.known-buys-route", () => createKnownBuysRoute({
    kit: sharedSocialRouteKit(),
    database: socialFeedDatabase,
    primary: socialPortfolioDatabase,
    pads: padReader(),
    trackedPoolMarket: readTrackedPoolMarket,
    cache: createReadCache<SharedKnownBuys>(HOME_PAGE_READ_TTL_MS, 256),
  }));
}
