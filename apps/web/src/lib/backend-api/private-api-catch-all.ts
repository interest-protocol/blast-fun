import { APP_HOME_PATH } from "@blast/core/modules/social/contracts/app-home.ts";
import { routePattern, type RoutePath } from "@blast/core/modules/backend-api/route-path.ts";
import { backendPrivateRequest } from "@blast/server/private/relay.ts";
import { keepListedCoins } from "#web/lib/listed-coins.server.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { readDevLaunchFilters, readsLegacyDevBoard } from "./dev-launch-filters.ts";

/** Routes arrive in Next's path priority order, with static segments first. */
export function createPrivateApiCatchAll(routes: ReadonlyArray<readonly [RoutePath, readonly string[]]>) {
  const matches = routes.map(([path, methods]) => {
    // Next also exposes HEAD through GET when a route only exports GET.
    const allowed = new Set([...methods, "OPTIONS"]);
    if (allowed.has("GET")) {
      allowed.add("HEAD");
    }
    return { pattern: routePattern(path), allowed, allow: [...allowed].sort().join(", ") };
  });

  return async function handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const match = matches.find(({ pattern }) => pattern.test(pathname));
    if (!match) {
      return new Response(null, { status: 404 });
    }
    if (!match.allowed.has(request.method)) {
      return new Response(null, { status: 405 });
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { Allow: match.allow } });
    }
    const devBoard = pathname === APP_HOME_PATH && webConfig().legacyDevLaunchFilters;
    // The board that Dev filters here names its raise coins by number.
    if (devBoard) await keepListedCoins();
    return readDevLaunchFilters(
      request,
      backendPrivateRequest,
      () => webConfig().legacyDevLaunchFilters,
      pathname === APP_HOME_PATH && readsLegacyDevBoard(webConfig()),
    );
  };
}
