import { APP_TRENDING_PATH, appTrendingCursorSchema, appTrendingUngraduatedSchema } from "@blast/core/modules/social/contracts/app-trending.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import type { SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter, socialSingle } from "../route-kit/validation.ts";
import { waitPlaces, within } from "../app-orders/perps/venue-limits.ts";
import type { TrendingLists } from "./lists.ts";

const NEXT_READ_MS = 5_000;
/** People who wait for a list that isn't here yet, for each process. Other work keeps its places, and what is here needs none. */
const WAITERS = 16;
/** The API gives up on a request after four seconds. */
const WAIT_MS = 2_700;

/** For everyone who is signed in. Nothing here is about the caller. */
export function createTrendingRoute({ kit, lists }: Readonly<{ kit: SocialRouteKit; lists: () => TrendingLists }>) {
  const places = waitPlaces<"list">(WAITERS, WAITERS, "app_trending");
  /** Whoever finds no place gets what is here. */
  const answer = <Value>(work: () => Promise<Value>, held: () => Promise<Value>) => places("list", () => within(WAIT_MS, work()), () => within(WAIT_MS, held())).catch(() => { throw new SocialRouteError("service_unavailable"); });
  return kit.route({ name: `GET ${APP_TRENDING_PATH}`, auth: "account", bucket: "social_app_trending", cache: "private" }, async (context) => {
    const query = new URL(context.request.url).searchParams;
    const [cursor, ungraduated] = [socialSingle(query, "cursor"), socialSingle(query, "ungraduated")];
    // A cursor names its list's launchpads itself.
    const place = cursor === null ? null : socialParameter(appTrendingCursorSchema, cursor, "cursor");
    const pads = ungraduated === null ? null : socialParameter(appTrendingUngraduatedSchema, ungraduated, "ungraduated");
    const page = await answer(() => (place === null ? lists().first(pads) : lists().at(place)), () => (place === null ? lists().firstNow(pads) : lists().atNow(place)));
    if (!page) throw new SocialRouteError("list_expired");
    return context.json({ ...page, next_read_ms: NEXT_READ_MS });
  });
}
