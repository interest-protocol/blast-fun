import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { marketUpstream } from "@blast/server/modules/launchpad-market/shared-runtime.ts";
import { socialPortfolioDatabase } from "../portfolio/runtime.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";
import { createFollowingPadRoutes } from "./route.ts";

export function followingPadRoutes(): ReturnType<typeof createFollowingPadRoutes> {
  return processSingleton("social.following-pads", () => createFollowingPadRoutes({ kit: sharedSocialRouteKit(), primary: socialPortfolioDatabase, upstream: marketUpstream }));
}
