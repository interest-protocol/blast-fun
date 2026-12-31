import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import {
  APP_FUNDING_DAYS, APP_PERPS_BOOK_PATH, APP_PERPS_MARKET_FUNDING_PATH, appBookLevelsSchema, appFundingRangeSchema, appPerpsMarketIdSchema, type AppMarketFunding,
} from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import { outlivingRequest } from "../../../../lib/request-work.ts";
import { createReadCache, peekSharedLoad, SHARED_READ_TTL_MS, type SharedPublicRead } from "../../read-cache.ts";
import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import { socialParameter, socialSingle } from "../../route-kit/validation.ts";
import type { AftermathApi } from "./aftermath/api.ts";
import { bookView, cutBook, marketFundingView, marketKey, type WholeBook } from "./aftermath/market-lists.ts";
import { createPerpsPlaces, isResting, patience, restAfterFailure, sharedVenueRead, VENUE_WAITERS, type PerpsPlaces } from "./venue-limits.ts";

const SECOND = 1_000;
const DAY = 86_400 * SECOND;
/** Everyone who looks at a market shares one read. After a failed one the last book serves for this long. */
const BOOK_MS = 2 * SECOND;
const BOOK_STALE_MS = 4 * SECOND;
/** A rate comes once an hour. */
const RATES_MS = 5 * 60 * SECOND;
/** After a failed read Aftermath isn't asked for the same again for this long. */
const REST_MS = 2 * SECOND;
const MARKETS = 200;
const LEVELS = 20;
const MOST_LEVELS = 50;
/** Nobody waits longer for a slow venue. */
const WAIT_MS = 1_500;
/** Who finds no place to wait looks for this long whether another server has the book. */
const LOOK_MS = 250;
const LOOK_AGAIN_MS = SECOND;
/** What was found serves this long while the next look runs, so only the first ones wait. */
const LOOK_KEPT_MS = 2 * SECOND;
/** With those who wait for a venue they stay under the places of `private-admission.ts`. */
const LOOKERS = 2;
/** Another server may store the book at any moment, so what was not there is looked for again soon. */
const MISSING_MS = 100;

type Venue = Readonly<{
  api: Pick<AftermathApi, "book" | "marketFunding" | "candles">;
  /** Whether a market is in the app's own list. Only that list reaches the venue, so nobody can make us ask for made-up markets. */
  has: (key: string) => boolean;
  /** The tier that all servers share, for books. Without it each process reads its own. */
  shared?: SharedPublicRead;
}>;
export type PerpsBookDependencies = Readonly<{
  kit: SocialRouteKit;
  /** Null while perps are off. */
  venue: () => Venue | null;
  /** Shared with the charts of `market-routes.ts`. */
  places?: PerpsPlaces;
  now?: () => number;
}>;

/** One market's order book and its funding, the same for everybody who is signed in. */
export function createPerpsBookRoutes({ kit, venue, places = createPerpsPlaces(), now = Date.now }: PerpsBookDependencies) {
  const books = createReadCache<WholeBook>(BOOK_MS, MARKETS, now, { ms: BOOK_STALE_MS, label: "app_perps.book", quiet: isResting });
  const rates = createReadCache<AppMarketFunding>(RATES_MS, MARKETS * 3, now);
  const rest = restAfterFailure(REST_MS, now);
  const inTime = patience(WAIT_MS, now);
  const booksInTime = patience(WAIT_MS, now, VENUE_WAITERS);
  type Stored = Readonly<{ readAtMs: number; value: WholeBook }>;
  const looks = createReadCache<Stored>(LOOK_AGAIN_MS, MARKETS, now, { ms: LOOK_KEPT_MS, label: "app_perps.book_look" });
  const looksInTime = patience(LOOK_MS, now, LOOKERS);
  const missing = new Map<string, number>();
  /** What another server stored. One look a second serves all, and few wait for it. */
  function storedBook(peek: NonNullable<SharedPublicRead["peek"]>, key: string): Promise<Stored> {
    return looksInTime.wait(key, looks.read(key, looksInTime.timed(key, async () => {
      if (now() - (missing.get(key) ?? 0) >= MISSING_MS) {
        const found = await peekSharedLoad<WholeBook>(peek, key).catch(() => null);
        if (found) return found;
        missing.set(key, now());
      }
      throw new Error("No server has the book.");
    })));
  }

  const route = (path: typeof APP_PERPS_BOOK_PATH | typeof APP_PERPS_MARKET_FUNDING_PATH, handler: (context: SocialRequestContext, open: Venue, id: string) => Promise<unknown>) =>
    kit.route({ name: `GET ${path}`, auth: "account", bucket: "social_app_perps", cache: "private" }, async (context) => {
      const open = venue();
      if (!open) throw new SocialRouteError("service_unavailable");
      const text = socialParameter(appPerpsMarketIdSchema, routeParams<typeof path>(path, new URL(context.request.url).pathname)?.market_id, "market_id");
      if (!open.has(text)) throw new SocialRouteError("not_found");
      return context.json(await handler(context, open, text.slice(marketKey("").length)));
    });
  const query = (context: SocialRequestContext, name: string) => socialSingle(new URL(context.request.url).searchParams, name);

  return Object.freeze({
    funding: route(APP_PERPS_MARKET_FUNDING_PATH, async (context, { api, shared }, id) => {
      const range = socialParameter(appFundingRangeSchema, query(context, "range") ?? "1d", "range");
      const key = `${id}:${range}`;
      const load = sharedVenueRead({ rest, shared, key: `app_perps.funding:${key}`, ttlMs: SHARED_READ_TTL_MS, now, load: () => outlivingRequest(async () => {
        const to = now();
        const from = to - APP_FUNDING_DAYS[range] * DAY;
        return marketFundingView(...await Promise.all([api.marketFunding(id, from, to), api.candles(id, "1h", from - DAY, to)]));
      }) });
      return places("history", () => inTime.wait(key, rates.read(key, inTime.timed(key, load))));
    }),
    book: route(APP_PERPS_BOOK_PATH, async (context, { api, shared }, id) => {
      const levels = socialParameter(appBookLevelsSchema, query(context, "levels") ?? LEVELS, "levels");
      let atMs = now();
      const key = `app_perps.book:${id}`;
      const load = sharedVenueRead({ rest, shared, key, ttlMs: BOOK_MS, now, load: () => outlivingRequest(async () => bookView(id, await api.book(id), MOST_LEVELS)) });
      const book = await booksInTime.wait(id, books.read(id, booksInTime.timed(id, load), (_age, readAtMs) => { atMs = readAtMs; })).catch(async (error: unknown) => {
        const stored = shared?.peek ? await storedBook(shared.peek, key).catch(() => null) : null;
        if (!stored) throw error;
        atMs = stored.readAtMs;
        return stored.value;
      });
      return cutBook(book, atMs, levels);
    }),
  });
}
export type PerpsBookRoutes = ReturnType<typeof createPerpsBookRoutes>;
