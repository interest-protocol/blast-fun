import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { currentQuote } from "./quotes.ts";
import { inspectMarket, type Watch } from "./monitor.ts";

export type Observation = Awaited<ReturnType<typeof inspectMarket>> | { step: "unavailable" };

/** A single interruptible poller per coin. No wallet access and no overlapping polls.
 * A degraded read replaces the previous opportunity instead of retaining a stale price.
 */
export function watchMarket(
  watch: Watch,
  intervalMs: number,
  publish: (result: Observation) => Effect.Effect<void>,
) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 300_000) {
    throw new RangeError("Invalid polling interval");
  }
  return Effect.tryPromise((signal) => inspectMarket(watch, signal)).pipe(
    Effect.timeout(intervalMs),
    Effect.catch(() => Effect.succeed({ step: "unavailable" } as const)),
    Effect.flatMap((result) => {
      if (!("buyOnSui" in result) || !result.buyOnSui || !result.buyOnRobinhood) return publish(result);
      const now = Date.now();
      return publish({
        ...result,
        buyOnSui: currentQuote(result.buyOnSui, now),
        buyOnRobinhood: currentQuote(result.buyOnRobinhood, now),
      });
    }),
    Effect.repeat(Schedule.spaced(intervalMs)),
  );
}
