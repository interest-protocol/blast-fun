import * as HttpServerResponse from "effect/http/HttpServerResponse";
import {
  invalidMarketParameters,
  type createMarketRead,
} from "@blast/server/modules/launchpad-market/routes.ts";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import { MarketDecodeErrors } from "../../data/api/market/MarketApi.ts";

export const marketDecodeErrors = HttpApiMiddleware.layerSchemaErrorTransform(
  MarketDecodeErrors,
  () => Effect.sync(() => wireResponse(invalidMarketParameters())),
);

export function marketHandler(read: ReturnType<typeof createMarketRead>) {
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    return wireResponse(yield* Effect.promise(() => read(new URL(request.originalUrl))));
  });
}

function wireResponse(response: Response) {
  return HttpServerResponse.raw(response, { status: response.status });
}
