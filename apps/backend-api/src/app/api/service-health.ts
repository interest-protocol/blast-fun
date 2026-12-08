import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { serviceHealth } from "@blast/server/modules/service-health/runtime.ts";
import { publishSocketHealth } from "@blast/server/modules/service-health/socket-sample.ts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

export function startSocketHealthPublisher(redis: RedisCommands, namespace: string) {
  const pass = Effect.tryPromise({
    try: () =>
      publishSocketHealth({ redis, namespace, read: () => serviceHealth({ maxAgeMs: 1_000 }) }),
    catch: errorLabel,
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => observeMetric("service.health.socket", { outcome: "failed", error })),
    ),
  );
  return Effect.repeat(pass, Schedule.spaced(1_000)).pipe(Effect.forkScoped, Effect.asVoid);
}
