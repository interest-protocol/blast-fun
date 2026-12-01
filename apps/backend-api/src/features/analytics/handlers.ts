import { publicJson } from "@blast/core/lib/http-errors.ts";
import type { readDailyAnalytics } from "@blast/server/modules/partner-api/v1/daily-analytics.ts";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

const headers = { "Cache-Control": "private, no-store" };

export function analyticsOverview(readOverview: typeof readDailyAnalytics) {
  return Effect.tryPromise({ try: readOverview, catch: (cause) => ({ cause }) }).pipe(
    Effect.match({
      onSuccess: (snapshot) => Response.json(snapshot, { headers }),
      onFailure: ({ cause }) =>
        publicJson({ error: { code: "service_unavailable" } }, { status: 503, headers }, cause),
    }),
    Effect.map((response) => HttpServerResponse.raw(response, { status: response.status })),
  );
}
