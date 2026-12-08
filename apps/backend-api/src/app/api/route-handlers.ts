import type * as Effect from "effect/Effect";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

/** Bind every registry endpoint once. Admitted owners retain their permit through interruption. */
export function bindEndpoints<Row extends { endpoint: { identifier: string } }, R>(
  group: { readonly endpoints: Readonly<Record<string, unknown>> },
  rows: readonly Row[],
  build: (row: Row) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
) {
  const bindings = rows.map((row) => {
    const effect = build(row);
    return [
      row.endpoint.identifier,
      { handler: () => effect, options: { uninterruptible: true } },
    ] as const;
  });
  const handlers = Object.fromEntries(bindings);
  for (const id of Object.keys(group.endpoints)) {
    if (!Object.hasOwn(handlers, id)) {
      throw new Error(`Missing HTTP handler for ${id}.`);
    }
  }
  return handlers as Record<Row["endpoint"]["identifier"], (typeof bindings)[number][1]>;
}
