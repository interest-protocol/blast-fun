import {
  createMarketRead,
  type MarketRoutesDependencies,
} from "@blast/server/modules/launchpad-market/routes.ts";
import { PARTNER_COIN_SEGMENT_LIMIT } from "@blast/server/modules/partner-api/v1/paths.ts";
import * as Layer from "effect/Layer";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { Api } from "../../data/api/Api.ts";
import { MarketApi } from "../../data/api/market/MarketApi.ts";
import { marketDecodeErrors, marketHandler } from "../../features/market/handlers.ts";
import { bindEndpoints } from "./route-handlers.ts";
import { apiRouter } from "./routing-request.ts";

export function createEffectHttp(
  dependencies: Pick<MarketRoutesDependencies, "upstream" | "timeoutMs">,
) {
  const read = createMarketRead(dependencies);
  const routes = Object.values(MarketApi.endpoints).map((endpoint) => ({ endpoint }));
  const group = HttpApiBuilder.group(Api, "market", (handlers) =>
    handlers.handleAll(
      bindEndpoints(routes, ({ endpoint }) => marketHandler(read, endpoint.identifier)),
    ),
  );
  return apiRouter(Api, group.pipe(Layer.provide(marketDecodeErrors)), PARTNER_COIN_SEGMENT_LIMIT);
}
