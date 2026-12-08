import { PARTNER_COIN_SEGMENT_LIMIT } from "@blast/core/modules/backend-api/public-read-routes.ts";
import * as Context from "effect/Context";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { ReadApi, readEndpoints } from "../../data/api/reads/ReadApi.ts";
import { ReadRequest, readHandler, type ReadOperation } from "../../features/reads/handlers.ts";
import { bindEndpoints } from "./route-handlers.ts";
import { apiRouter, routingRequest } from "./routing-request.ts";

export function createReadHttp() {
  const group = HttpApiBuilder.group(ReadApi, "reads", (handlers) =>
    handlers.handleAll(
      bindEndpoints(ReadApi.groups.reads, readEndpoints, ({ route }) => readHandler(route)),
    ),
  );
  const { handler, dispose } = apiRouter(ReadApi, group, PARTNER_COIN_SEGMENT_LIMIT * 3);
  return { handle, dispose };

  async function handle(request: Request, run: ReadOperation) {
    let failure: { cause: unknown } | undefined;
    const response = await handler(
      routingRequest(request),
      Context.make(ReadRequest, {
        run,
        onFailure(cause) {
          failure = { cause };
        },
      }),
    );
    // Preserve the transport's separate first-party and partner error envelopes.
    if (failure) {
      throw failure.cause;
    }
    return response;
  }
}
