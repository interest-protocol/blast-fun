import type { NonMarketReadRoute } from "@blast/core/modules/backend-api/public-read-routes.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

export type ReadOperation = (route: NonMarketReadRoute) => Promise<Response>;

export class ReadRequest extends Context.Service<
  ReadRequest,
  { run: ReadOperation; onFailure: (cause: unknown) => void }
>()("blast/backend-api/reads/ReadRequest") {}

export function readHandler(route: NonMarketReadRoute) {
  return Effect.gen(function* () {
    const { run, onFailure } = yield* ReadRequest;
    return yield* Effect.tryPromise({ try: () => run(route), catch: (cause) => ({ cause }) }).pipe(
      Effect.match({
        onSuccess: (response) => HttpServerResponse.raw(response, { status: response.status }),
        onFailure: ({ cause }) => {
          onFailure(cause);
          return HttpServerResponse.empty({ status: 500 });
        },
      }),
    );
  });
}
