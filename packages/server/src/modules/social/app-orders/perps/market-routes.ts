import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import {
  APP_PERP_CANDLES, APP_PERPS_MARKET_CANDLES_PATH, APP_PERPS_MARKET_LINES_PATH, APP_PERPS_MARKET_LIVE_PATH, APP_PERPS_MARKET_PATH, APP_PERPS_MARKETS_PATH,
  appPerpAfterSchema, appPerpCandleIntervalSchema, appPerpCandleLimitSchema, appPerpMarketIdSchema, type AppPerpCandle, type AppPerpMarket,
} from "@blast/core/modules/social/contracts/app-perps.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import { socialParameter, socialSingle } from "../../route-kit/validation.ts";
import type { PerpsMarkets, TimedCandles } from "./markets.ts";
import { createPerpsPlaces, type PerpsPlaces } from "./venue-limits.ts";

const LINES_READ_MS = 60_000;

type MarketPath = typeof APP_PERPS_MARKET_PATH | typeof APP_PERPS_MARKET_CANDLES_PATH | typeof APP_PERPS_MARKET_LIVE_PATH;
export type PerpsMarketRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** Null while perps are off. */
  markets: () => PerpsMarkets | null;
  /** How long the app waits before it reads an open market or a list again. */
  readMs: () => Readonly<{ coin: number; list: number }>;
  /** Shared with the funding of `book-routes.ts`. */
  places?: PerpsPlaces;
}>;

const newestOf = ({ candles, readAtMs }: TimedCandles): string | null => (candles.length > 0 ? `${candles.at(-1)!.bucket_start}-${readAtMs}` : null);

/** What changed since the last candle that the app has. That one may have grown, so it comes again. Candles that were read no later than the app's own bring nothing, so a server that is behind never takes it back. */
export function changedSince(tail: TimedCandles | null, after: string | null): Readonly<{ candles: AppPerpCandle[]; newest: string | null; gap: boolean }> {
  const [start, readAtMs] = (after?.split("-") ?? []).map(Number);
  if (!tail || (readAtMs !== undefined && tail.readAtMs <= readAtMs)) return { candles: [], newest: after, gap: false };
  const candles = tail.candles.filter(({ bucket_start: bucket }) => start === undefined || bucket >= start);
  return { candles, newest: newestOf({ ...tail, candles }) ?? after, gap: start !== undefined && tail.candles.length > 0 && tail.candles[0]!.bucket_start > start };
}

/** Markets for everyone who is signed in. No account is loaded, because nothing here is about the caller. */
export function createPerpsMarketRoutes({ kit, markets, readMs, places = createPerpsPlaces() }: PerpsMarketRouteDependencies) {
  const route = (path: string, handler: (context: SocialRequestContext, markets: PerpsMarkets) => Promise<unknown>) =>
    kit.route({ name: `GET ${path}`, auth: "account", bucket: "social_app_perps_market", cache: "private" }, async (context) => {
      const open = markets();
      if (!open) throw new SocialRouteError("service_unavailable");
      return context.json(await handler(context, open));
    });

  const query = (context: SocialRequestContext, name: string) => socialSingle(new URL(context.request.url).searchParams, name);
  const intervalOf = (context: SocialRequestContext) => socialParameter(appPerpCandleIntervalSchema, query(context, "interval") ?? "1m", "interval");
  function keyOf(context: SocialRequestContext, path: MarketPath, open: PerpsMarkets): string {
    const key = socialParameter(appPerpMarketIdSchema, routeParams<typeof path>(path, new URL(context.request.url).pathname)?.market_id, "market_id");
    if (!open.has(key)) throw new SocialRouteError("not_found");
    return key;
  }
  async function marketOf(open: PerpsMarkets, key: string): Promise<AppPerpMarket> {
    const market = await open.market(key);
    if (!market) throw new SocialRouteError("service_unavailable");
    return market;
  }

  return Object.freeze({
    list: route(APP_PERPS_MARKETS_PATH, async (_context, open) => {
      const { markets: found, missing } = await places("list", open.list, open.heldList);
      return { markets: found, missing_venues: missing, next_read_ms: readMs().list };
    }),
    lines: route(APP_PERPS_MARKET_LINES_PATH, async (_context, open) => ({ ...await places("history", open.lines), next_read_ms: LINES_READ_MS })),
    market: route(APP_PERPS_MARKET_PATH, async (context, open) => ({ market: await marketOf(open, keyOf(context, APP_PERPS_MARKET_PATH, open)), next_read_ms: readMs().coin })),
    candles: route(APP_PERPS_MARKET_CANDLES_PATH, async (context, open) => {
      const key = keyOf(context, APP_PERPS_MARKET_CANDLES_PATH, open);
      const interval = intervalOf(context);
      const limit = socialParameter(appPerpCandleLimitSchema, query(context, "limit") ?? APP_PERP_CANDLES, "limit");
      const read = await places("history", () => open.candles(key, interval, limit));
      return { market_id: key, interval, candles: read.candles, newest: newestOf(read) };
    }),
    live: route(APP_PERPS_MARKET_LIVE_PATH, async (context, open) => {
      const key = keyOf(context, APP_PERPS_MARKET_LIVE_PATH, open);
      const interval = intervalOf(context);
      const text = query(context, "after");
      const after = text === null ? null : socialParameter(appPerpAfterSchema, text, "after");
      const live = async (tail: TimedCandles | null) => ({ market: await marketOf(open, key), market_id: key, interval, ...changedSince(tail, after), next_read_ms: readMs().coin });
      return places("live", async () => {
        // The price still moves when the candles can't be read.
        const [tail] = await Promise.all([open.tail(key, interval).catch(() => null), marketOf(open, key)]);
        // Slow candles may outlive a price, so the market is what holds now.
        return live(tail);
      }, () => live(null));
    }),
  });
}
export type PerpsMarketRoutes = ReturnType<typeof createPerpsMarketRoutes>;
