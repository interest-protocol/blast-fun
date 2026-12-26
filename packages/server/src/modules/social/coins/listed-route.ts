import { coinCatalogIsPartial, installedCoinCatalog, LISTED_COINS_PATH, type ListedCoinsResponse } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

/** `GET /api/social/coins/listed`: the list this process works with. */
export function createListedCoinsRoute(kit: SocialRouteKit) {
  return kit.route({ name: `GET ${LISTED_COINS_PATH}`, auth: "none", cache: "private" }, async (ctx) => {
    const catalog = installedCoinCatalog();
    if (!catalog) throw new SocialRouteError("service_unavailable");
    return ctx.json({ coins: catalog.rows, ...(coinCatalogIsPartial() && { partial: true as const }) } satisfies ListedCoinsResponse);
  });
}
