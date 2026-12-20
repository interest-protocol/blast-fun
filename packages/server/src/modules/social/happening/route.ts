import { communityOnly } from "../community-trending.ts";
import type { HappeningDatabase } from "@blast/server/modules/social/happening/top-coins.ts";
import type { SocialConfig } from "@blast/core/modules/social/contracts/config.ts";
import { HAPPENING_RECENT_PRESALES_PARAM, SOCIAL_HAPPENING_ROUTE } from "@blast/core/modules/social/contracts/happening.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { createHappeningReader } from "@blast/server/modules/social/happening/read.ts";
import type { TopCoinCountsHold } from "@blast/server/modules/social/happening/top-coin-counts.ts";

export type SocialHappeningRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The read replica in production (`socialFeedPool`). Resolved per shared read, never a request transaction or signal. */
  database: () => HappeningDatabase;
  config: () => Promise<SocialConfig>;
  now?: () => number;
  /** This process's held Top coins counts; its own by default. */
  topCoinCounts?: TopCoinCountsHold;
}>;

/**
 * `GET /api/social/happening` (contract in `contracts/happening.ts`): public,
 * no authentication (no token or cookie is read), bucket `social_read`, a 200
 * publicly cached (`SOCIAL_PUBLIC_CACHE_CONTROL`); errors are `no-store`.
 * The Discover variant includes recently backed presales.
 */
export function createSocialHappeningRoute(dependencies: SocialHappeningRouteDependencies) {
  const { kit, database, config } = dependencies;
  const read = createHappeningReader(database, dependencies.now ?? Date.now, dependencies.topCoinCounts);
  return Object.freeze({
    GET: kit.route(
      { name: SOCIAL_HAPPENING_ROUTE, auth: "none", bucket: "social_read", cache: "public" },
      async (context) => {
        const params = new URL(context.request.url).searchParams;
        const recentPresales = params.get(HAPPENING_RECENT_PRESALES_PARAM);
        return context.json(await read({
          communityOnly: communityOnly(params),
          config: await config(),
          hiddenKinds: context.hiddenKinds,
          recentPresales: recentPresales === "1" || recentPresales === "2" ? recentPresales : undefined,
        }));
      },
    ),
  });
}
