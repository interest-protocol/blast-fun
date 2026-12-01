import { ANALYTICS_OVERVIEW_PATH } from "@blast/core/modules/backend-api/analytics-routes.ts";
import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";

export const AnalyticsHttpApi = HttpApi.make("blast-analytics").add(
  HttpApiGroup.make("analytics").add(
    HttpApiEndpoint.get("overview", ANALYTICS_OVERVIEW_PATH, { success: Schema.Unknown }),
  ),
);
