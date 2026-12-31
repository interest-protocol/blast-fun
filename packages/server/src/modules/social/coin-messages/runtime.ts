import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { findBlockedTerm } from "@blast/core/modules/social/config/reader.ts";
import { readTrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import { socialFeedDatabase } from "../feed/runtime.ts";
import { padReader } from "../pads/runtime.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";
import { readSentCoin } from "./sent-coin.ts";
import { createCoinMessageRoutes } from "./route.ts";

export function coinMessageRoutes(): ReturnType<typeof createCoinMessageRoutes> {
  return processSingleton("social.coin-message-routes", () => createCoinMessageRoutes({
    kit: sharedSocialRouteKit(),
    database: () => autocommitReader(primaryPool(), "social", { label: "social.messages" }),
    findBlockedTerm,
    sentCoinOf: (coinKey) => readSentCoin(socialFeedDatabase(), padReader(), coinKey, { nowMs: Date.now(), trackedPoolMarket: readTrackedPoolMarket }),
  }));
}
