import { APP_HOME_PATH } from "@blast/core/modules/social/contracts/app-home.ts";
import { LAUNCH_DRAFT_RESUME_PARAMETER, SOCIAL_LAUNCH_DRAFTS_PATH } from "@blast/core/modules/social/contracts/launch.ts";
import { routePattern, type RoutePath } from "@blast/core/modules/backend-api/route-path.ts";
import { backendPrivateRequest } from "@blast/server/private/relay.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { readDevLaunchFilters } from "./dev-launch-filters.ts";
import { readLatestLaunchDraft } from "./latest-launch-draft.ts";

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
    const { pathname, searchParams } = new URL(request.url);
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
    if (request.method === "GET" && pathname === SOCIAL_LAUNCH_DRAFTS_PATH && searchParams.get(LAUNCH_DRAFT_RESUME_PARAMETER) === "true") {
      return readLatestLaunchDraft(request, backendPrivateRequest);
    }
    const config = pathname === APP_HOME_PATH ? webConfig() : null;
    return readDevLaunchFilters(
      request,
      backendPrivateRequest,
      () => webConfig().legacyDevLaunchFilters,
      // With the Dev publisher, the relay reads its board first and owns the one legacy fallback.
      config !== null && config.legacyDevHomeBoard && !config.relay.devHomeBoard,
    );
  };
}
