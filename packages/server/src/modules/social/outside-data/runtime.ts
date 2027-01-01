import { processSingleton } from "@blast/core/lib/process-singleton.ts";

import { appPerpsMarkets } from "../app-orders/perps/runtime.ts";
import { readLargeCoins } from "../app-trending/runtime.ts";
import { socialFeedDatabase } from "../feed/runtime.ts";
import { homeXFollowers, xFollowersEnabled } from "../home/x-followers.ts";
import { socialPortfolioDatabase } from "../portfolio/runtime.ts";
import { createOutsideData } from "./outside-data.ts";
import { readHomeXIds } from "./x-ids.ts";

/** This process's outside data (`apps/backend-api/src/app/api/outside-data.ts` keeps it ready). */
export const outsideData = () => processSingleton("social.outside-data", () => createOutsideData({
  largeCoins: readLargeCoins,
  perps: appPerpsMarkets,
  xIds: async () => (xFollowersEnabled() ? readHomeXIds({ replica: socialFeedDatabase(), primary: socialPortfolioDatabase() }) : []),
  followers: homeXFollowers(),
}));
