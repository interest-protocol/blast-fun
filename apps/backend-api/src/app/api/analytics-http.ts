import type { readDailyAnalytics } from "@blast/server/modules/partner-api/v1/daily-analytics.ts";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { AnalyticsHttpApi } from "../../data/api/analytics/AnalyticsHttpApi.ts";
import { analyticsOverview } from "../../features/analytics/handlers.ts";
import { EXACT_ROUTER_CONFIG } from "./routing-request.ts";

export function createAnalyticsHttp(readOverview: typeof readDailyAnalytics) {
  const overview = analyticsOverview(readOverview);
  const handlers = HttpApiBuilder.group(AnalyticsHttpApi, "analytics", (group) =>
    group.handle("overview", () => overview, { uninterruptible: true }),
  );
  const routes = HttpApiBuilder.layer(AnalyticsHttpApi).pipe(
    Layer.provide(handlers),
    Layer.provide(HttpServer.layerServices),
  );
  return HttpRouter.toWebHandler(routes, {
    disableLogger: true,
    routerConfig: EXACT_ROUTER_CONFIG,
  });
}
