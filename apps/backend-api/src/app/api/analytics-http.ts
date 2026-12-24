import type { readDailyAnalytics } from "@blast/server/modules/partner-api/v1/daily-analytics.ts";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { AnalyticsHttpApi } from "../../data/api/analytics/AnalyticsHttpApi.ts";
import { analyticsOverview } from "../../features/analytics/handlers.ts";
import { apiRouter } from "./routing-request.ts";

export function createAnalyticsHttp(readOverview: typeof readDailyAnalytics) {
  const overview = analyticsOverview(readOverview);
  const handlers = HttpApiBuilder.group(AnalyticsHttpApi, "analytics", (group) =>
    group.handle("overview", () => overview, { uninterruptible: true }),
  );
  return apiRouter(AnalyticsHttpApi, handlers);
}
