import type { PrivateContext, PrivateHandlers } from "@blast/server/private/handler.ts";
import * as Context from "effect/Context";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { PrivateApi, privateEndpoints } from "../../data/api/private/PrivateApi.ts";
import { PrivateRequest, privateHandler } from "../../features/private/handlers.ts";
import { TRANSPORT_LIMITS } from "../../transport/contracts.ts";
import { bindEndpoints } from "./route-handlers.ts";
import { apiRouter, routingRequest } from "./routing-request.ts";

export function createPrivateHttp(operations: PrivateHandlers) {
  const group = HttpApiBuilder.group(PrivateApi, "private", (handlers) =>
    handlers.handleAll(
      bindEndpoints(PrivateApi.groups.private, privateEndpoints, ({ id }) =>
        privateHandler(operations, id),
      ),
    ),
  );
  const { handler, dispose } = apiRouter(PrivateApi, group, TRANSPORT_LIMITS.headerBytes * 3);
  return {
    handle: (request: Request, context: PrivateContext) =>
      handler(routingRequest(request), Context.make(PrivateRequest, { request, context })),
    dispose,
  };
}
