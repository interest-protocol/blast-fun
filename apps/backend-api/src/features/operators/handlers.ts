import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { OperatorRouteId } from "@blast/core/modules/backend-api/operator-routes.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

export type OperatorHandlers = Readonly<
  Record<OperatorRouteId, (request: Request) => Promise<Response>>
>;

export class OperatorRequest extends Context.Service<OperatorRequest, Request>()(
  "blast/backend-api/operators/OperatorRequest",
) {}

export function operatorHandler(
  operation: OperatorHandlers[OperatorRouteId],
  failed: (cause: unknown) => Response,
) {
  return Effect.gen(function* () {
    const request = yield* OperatorRequest;
    const response = yield* Effect.tryPromise({
      try: () => operation(request),
      catch: failed,
    }).pipe(Effect.catch(Effect.succeed));
    return HttpServerResponse.raw(response, { status: response.status });
  });
}
