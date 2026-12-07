import * as HttpServerResponse from "effect/http/HttpServerResponse";
import {
  invalidMarketParameters,
  type createMarketRead,
} from "@blast/server/modules/launchpad-market/routes.ts";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import { MarketDecodeErrors, type MarketApi } from "../../data/api/market/MarketApi.ts";

export const marketDecodeErrors = HttpApiMiddleware.layerSchemaErrorTransform(
  MarketDecodeErrors,
  () => Effect.sync(() => wireResponse(invalidMarketParameters())),
);

export function marketHandler(
  read: ReturnType<typeof createMarketRead>,
  id: keyof typeof MarketApi.endpoints,
) {
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = new URL(request.originalUrl);
    // Private reads always use the current answer. Only public reads request checkpoint freshness.
    if (
      id === "walletLaunches" ||
      id === "walletLaunchRewards" ||
      id === "walletHolderRewards" ||
      id === "creatorClaims"
    ) {
      url.searchParams.delete("at");
    }
    return wireResponse(yield* Effect.promise(() => read(url)));
  });
}

function wireResponse(response: Response) {
  return HttpServerResponse.raw(response, { status: response.status });
}
