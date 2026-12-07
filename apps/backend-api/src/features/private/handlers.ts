import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { publicErrorResponse } from "@blast/core/lib/http-errors.ts";
import { trackRequestWork } from "@blast/server/lib/request-work.ts";
import {
  withErrorBoundary,
  type PrivateContext,
  type PrivateHandlers,
} from "@blast/server/private/handler.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

export class PrivateRequest extends Context.Service<
  PrivateRequest,
  { request: Request; context: PrivateContext }
>()("blast/backend-api/private/PrivateRequest") {}

export function privateHandler(operations: PrivateHandlers, id: keyof PrivateHandlers) {
  const operation = Object.hasOwn(operations, id) ? operations[id] : undefined;
  if (!operation) {
    throw new Error(`Missing private owner for ${id}.`);
  }
  const handle = withErrorBoundary(operation);
  return Effect.gen(function* () {
    const { request, context } = yield* PrivateRequest;
    if (context.proof.route.id !== id || context.proof.route.method !== request.method) {
      return wireResponse(publicErrorResponse("not_found", "Not found.", 404));
    }
    const response = yield* Effect.promise(() => handle(request, context));
    if (request.method === "HEAD" && response.body) {
      trackRequestWork(response.body.cancel().catch(() => undefined));
    }
    return wireResponse(response);
  });
}

function wireResponse(response: Response) {
  return HttpServerResponse.raw(response, { status: response.status });
}
