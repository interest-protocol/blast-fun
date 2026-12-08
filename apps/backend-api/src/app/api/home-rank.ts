import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { isSocialEnabled, isTradingVisible } from "@blast/core/lib/social-flag.ts";
import type { HomeRankWindow } from "@blast/core/modules/social/contracts/home-rank.ts";
import {
  createHomeRankPublisher,
  HOME_RANK_POLL_MS,
} from "@blast/server/modules/social/home/rank-publisher.ts";
import { readPublicHomeRank } from "@blast/server/modules/social/home/runtime.ts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/** Own the shared publisher fiber for the lifetime of this API process. */
export function startHomeRankPublisher(
  redis: RedisCommands,
  namespace: string,
  enabled: boolean,
  window: HomeRankWindow,
  read: (
    signal: AbortSignal,
    window: HomeRankWindow,
  ) => ReturnType<typeof readPublicHomeRank> = readPublicHomeRank,
  pollMs = HOME_RANK_POLL_MS,
) {
  const visible = () => enabled && isSocialEnabled() && isTradingVisible();
  if (!visible()) {
    return Effect.void;
  }
  const publisher = createHomeRankPublisher({
    redis,
    namespace,
    window,
    read: (signal) => read(signal, window),
    visible,
  });
  const pass = Effect.tryPromise({ try: () => publisher.tick(), catch: errorLabel }).pipe(
    Effect.tap((outcome) =>
      Effect.sync(() => observeMetric("social.home.rank", { outcome }, { sampleRate: 0.05 })),
    ),
    Effect.catch((error) =>
      Effect.sync(() => observeMetric("social.home.rank", { outcome: "failed", error })),
    ),
  );
  return Effect.acquireUseRelease(
    Effect.succeed(publisher),
    () => Effect.repeat(pass, Schedule.spaced(pollMs)),
    () =>
      Effect.promise(async () => {
        try {
          await publisher.stop();
        } catch (error) {
          // The lease expires if Redis is unavailable during drain.
          observeMetric("social.home.rank", {
            outcome: "release_failed",
            error: errorLabel(error),
          });
        }
      }),
  ).pipe(Effect.forkScoped, Effect.asVoid);
}
