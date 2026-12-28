import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import {
  APP_PERP_CANDLES, APP_PERPS_MARKET_CANDLES_PATH, APP_PERPS_MARKET_LINES_PATH, APP_PERPS_MARKET_LIVE_PATH, APP_PERPS_MARKET_PATH, APP_PERPS_MARKETS_PATH,
  appPerpAfterSchema, appPerpCandleIntervalSchema, appPerpCandleLimitSchema, appPerpMarketIdSchema, type AppPerpCandle, type AppPerpMarket,
} from "@blast/core/modules/social/contracts/app-perps.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import { socialParameter, socialSingle } from "../../route-kit/validation.ts";
import type { PerpsMarkets } from "./markets.ts";

const LINES_READ_MS = 60_000;

type MarketPath = typeof APP_PERPS_MARKET_PATH | typeof APP_PERPS_MARKET_CANDLES_PATH | typeof APP_PERPS_MARKET_LIVE_PATH;
export type PerpsMarketRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** Null while perps are off. */
  markets: () => PerpsMarkets | null;
  /** How long the app waits before it reads an open market or a list again. */
  readMs: () => Readonly<{ coin: number; list: number }>;
}>;

/** What changed since the last candle that the app has. That one may have grown, so it comes again. */
export function changedSince(tail: readonly AppPerpCandle[], after: number | null): Readonly<{ candles: AppPerpCandle[]; newest: string | null; gap: boolean }> {
  const candles = tail.filter(({ bucket_start: start }) => after === null || start >= after);
  // An answer from a server that is behind must not take the app back.
  const newest = candles.at(-1)?.bucket_start ?? after;
  return { candles, newest: newest === null ? null : String(newest), gap: after !== null && tail.length > 0 && tail[0]!.bucket_start > after };
}

/** Markets for everyone who is signed in. No account is loaded, because nothing here is about the caller. */
export function createPerpsMarketRoutes({ kit, markets, readMs }: PerpsMarketRouteDependencies) {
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
      const { markets: found, missing } = await open.list();
      return { markets: found, missing_venues: missing, next_read_ms: readMs().list };
    }),
    lines: route(APP_PERPS_MARKET_LINES_PATH, async (_context, open) => ({ ...await open.lines(), next_read_ms: LINES_READ_MS })),
    market: route(APP_PERPS_MARKET_PATH, async (context, open) => ({ market: await marketOf(open, keyOf(context, APP_PERPS_MARKET_PATH, open)), next_read_ms: readMs().coin })),
    candles: route(APP_PERPS_MARKET_CANDLES_PATH, async (context, open) => {
      const key = keyOf(context, APP_PERPS_MARKET_CANDLES_PATH, open);
      const interval = intervalOf(context);
      const limit = socialParameter(appPerpCandleLimitSchema, query(context, "limit") ?? APP_PERP_CANDLES, "limit");
      return { market_id: key, interval, candles: await open.candles(key, interval, limit) };
    }),
    live: route(APP_PERPS_MARKET_LIVE_PATH, async (context, open) => {
      const key = keyOf(context, APP_PERPS_MARKET_LIVE_PATH, open);
      const interval = intervalOf(context);
      const text = query(context, "after");
      const after = text === null ? null : Number(socialParameter(appPerpAfterSchema, text, "after"));
      // The price still moves when the candles can't be read.
      const [market, tail] = await Promise.all([marketOf(open, key), open.tail(key, interval).catch(() => [])]);
      return { market, market_id: key, interval, ...changedSince(tail, after), next_read_ms: readMs().coin };
    }),
  });
}
export type PerpsMarketRoutes = ReturnType<typeof createPerpsMarketRoutes>;
