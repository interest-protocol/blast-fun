import { PAD_HOME_TICK_MS } from "@blast/server/modules/launchpad-market/pad-home.ts";
import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { isSocialEnabled, isTradingVisible } from "@blast/core/lib/social-flag.ts";
import {
  createHomeRankPublisher,
  HOME_RANK_POLL_MS,
} from "@blast/server/modules/social/home/rank-publisher.ts";
import { HOME_LANES_PUBLISH_MS } from "@blast/core/modules/social/contracts/home-lanes-wire.ts";
import { createHomeLanesPublisher } from "@blast/server/modules/social/home/lanes-publisher.ts";
import {
  readPublicAppHome,
  readPublicHomeRank,
  traderPnlRefresher,
} from "@blast/server/modules/social/home/runtime.ts";
import { createTraderPnlPublisher } from "@blast/server/modules/social/home/trader-pnl-publisher.ts";
import { TRADER_PNL_TICK_MS } from "@blast/server/modules/social/home/trader-pnl.ts";
import { createPriceAlertJob } from "@blast/server/modules/social/price-alerts/runtime.ts";
import { PRICE_ALERT_TICK_MS } from "@blast/server/modules/social/price-alerts/watch.ts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/** Own the shared publisher fiber for the lifetime of this API process. */
export function startHomePublisher(
  kind: "rank" | "lanes",
  redis: RedisCommands,
  namespace: string,
  enabled: boolean,
) {
  const visible = () => enabled && isSocialEnabled() && isTradingVisible();
  if (!visible()) {
    return Effect.void;
  }
  const options = { redis, namespace, visible };
  const [publisher, interval] =
    kind === "rank"
      ? ([
          createHomeRankPublisher({ ...options, read: readPublicHomeRank }),
          HOME_RANK_POLL_MS,
        ] as const)
      : ([
          createHomeLanesPublisher({ ...options, read: readPublicAppHome }),
          HOME_LANES_PUBLISH_MS,
        ] as const);
  const metric = `social.home.${kind}` as const;
  const pass = Effect.tryPromise({ try: () => publisher.tick(), catch: errorLabel }).pipe(
    Effect.tap((outcome) =>
      Effect.sync(() => observeMetric(metric, { outcome }, { sampleRate: 0.05 })),
    ),
    Effect.catch((error) => Effect.sync(() => observeMetric(metric, { outcome: "failed", error }))),
  );
  return Effect.acquireUseRelease(
    Effect.succeed(publisher),
    () => Effect.repeat(pass, Schedule.spaced(interval)),
    () =>
      Effect.promise(async () => {
        try {
          await publisher.stop();
        } catch (error) {
          // The lease expires if Redis is unavailable during drain.
          observeMetric(metric, {
            outcome: "release_failed",
            error: errorLabel(error),
          });
        }
      }),
  ).pipe(Effect.forkScoped, Effect.asVoid);
}

/**
 * Own the PnL leaderboard's refresher fiber for the lifetime of this API process: one process at a
 * time (a Redis lease) keeps every account's last complete all-time figure (`trader-pnl.ts`).
 */
export function startTraderPnlPublisher(redis: RedisCommands, namespace: string, enabled: boolean) {
  const visible = () => enabled && isSocialEnabled();
  if (!visible()) {
    return Effect.void;
  }
  const publisher = createTraderPnlPublisher({
    redis,
    namespace,
    visible,
    refresher: traderPnlRefresher(),
  });
  const metric = "social.home.trader_pnl" as const;
  const pass = Effect.tryPromise({ try: () => publisher.tick(), catch: errorLabel }).pipe(
    Effect.tap((outcome) =>
      Effect.sync(() =>
        typeof outcome === "string"
          ? observeMetric(metric, { outcome }, { sampleRate: 0.05 })
          : observeMetric(metric, {
              outcome: "ticked",
              ...outcome,
              // Who is over even the long bound: named so the board's top can be checked against them.
              over_limit: outcome.over_limit.length,
              over_limit_accounts: outcome.over_limit.slice(0, 20).join(","),
            }),
      ),
    ),
    Effect.catch((error) => Effect.sync(() => observeMetric(metric, { outcome: "failed", error }))),
  );
  return Effect.acquireUseRelease(
    Effect.succeed(publisher),
    () => Effect.repeat(pass, Schedule.spaced(TRADER_PNL_TICK_MS)),
    () =>
      Effect.promise(async () => {
        try {
          await publisher.stop();
        } catch (error) {
          observeMetric(metric, { outcome: "release_failed", error: errorLabel(error) });
        }
      }),
  ).pipe(Effect.forkScoped, Effect.asVoid);
}

/** Own the price alerts' watch (`price-alerts/watch.ts`) for the lifetime of this API process: one process at a time (a Redis lease) checks them. */
export function startPriceAlertWatch(redis: RedisCommands, namespace: string, coinsAtOnce: number) {
  if (coinsAtOnce === 0) {
    return Effect.void;
  }
  const job = createPriceAlertJob({ redis, namespace, visible: isSocialEnabled, coinsAtOnce });
  const metric = "social.price_alert_watch" as const;
  const pass = Effect.tryPromise({ try: () => job.tick(), catch: errorLabel }).pipe(
    Effect.tap((outcome) =>
      Effect.sync(() =>
        observeMetric(
          metric,
          typeof outcome === "string" ? { outcome } : { outcome: "ticked", ...outcome },
          { sampleRate: 0.05 },
        ),
      ),
    ),
    Effect.catch((error) => Effect.sync(() => observeMetric(metric, { outcome: "failed", error }))),
  );
  return Effect.acquireUseRelease(
    Effect.succeed(job),
    () => Effect.repeat(pass, Schedule.spaced(PRICE_ALERT_TICK_MS)),
    () =>
      Effect.promise(async () => {
        try {
          await job.stop();
        } catch (error) {
          observeMetric(metric, { outcome: "release_failed", error: errorLabel(error) });
        }
      }),
  ).pipe(Effect.forkScoped, Effect.asVoid);
}

/** Keeps the iPhone app's first screen ready (`pad-home.ts`). The processes share its reads, so all of them do this. */
export function keepPadHomeReady(
  home: Readonly<{ keepReady: () => Promise<void>; stop: () => void }>,
) {
  return Effect.acquireUseRelease(
    Effect.succeed(home),
    () => Effect.promise(home.keepReady).pipe(Effect.repeat(Schedule.spaced(PAD_HOME_TICK_MS))),
    () => Effect.sync(home.stop),
  ).pipe(Effect.forkScoped, Effect.asVoid);
}
