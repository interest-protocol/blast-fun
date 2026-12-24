import { configuredRedis } from "@blast/core/lib/redis.ts";
import {
  endPartnerVerifierPool,
  partnerVerifierPool,
  primaryPool,
} from "@blast/core/modules/database/pool.ts";
import { coinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { marketUpstream } from "@blast/server/modules/launchpad-market/shared-runtime.ts";
import { runCleanup } from "@blast/server/modules/mission-control/maintenance/service.ts";
import { configuredPartnerRecognition } from "@blast/server/modules/partner-api-keys/recognition.ts";
import { partnerKeyReader } from "@blast/server/modules/partner-api-keys/repository.ts";
import { readDailyAnalytics } from "@blast/server/modules/partner-api/v1/daily-analytics.ts";
import { createPartnerV1Handlers } from "@blast/server/modules/partner-api/v1/handlers.ts";
import { startApiListedCoins } from "@blast/server/modules/social/coins/runtime.ts";
import { PRIVATE_HANDLERS } from "@blast/server/private/api.ts";
import { SOCIAL_HOME_HANDLERS } from "@blast/server/private/social-home.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { startHomeLanesPublisher } from "./home-lanes.ts";
import { startHomeRankPublisher } from "./home-rank.ts";
import { createBackendApi } from "./routing.ts";
import { createEffectHttp } from "./effect-http.ts";
import { createAnalyticsHttp } from "./analytics-http.ts";
import { createCronHttp } from "./cron-http.ts";
import { backendConfig } from "./config.ts";
import { openDevHomePublisherSource, withDevHomeSnapshot } from "./dev-home-publisher.ts";
import { createBackendOperators } from "./operators.ts";
import { createPrivateHttp } from "./private-http.ts";
import { logBackendListening } from "../logging.ts";
import { createBackendServer } from "../server.ts";

export function startBackend() {
  const config = backendConfig();
  const devHomeSource = openDevHomePublisherSource(config.devHomePublisherDatabaseUrl);
  const redis = configuredRedis("quota")!;
  // Replay deadlines may retire this socket without retiring quota/classifier work.
  // Both connections still use the same durable Redis store and hash slot.
  const privateReplayRedis = configuredRedis("private-replay")!;
  const recognition = configuredPartnerRecognition(primaryPool());
  const effectHttp = createEffectHttp({ upstream: marketUpstream });
  const cronHttp = createCronHttp(() => runCleanup(primaryPool()));
  const analyticsHttp = config.analyticsOverviewToken && createAnalyticsHttp(readDailyAnalytics);
  const privateHttp = createPrivateHttp(
    devHomeSource
      ? {
          ...PRIVATE_HANDLERS,
          "app.home": withDevHomeSnapshot(
            redis,
            config.namespace,
            "launches",
            SOCIAL_HOME_HANDLERS["app.home"],
          ),
          "social.home": withDevHomeSnapshot(
            redis,
            config.namespace,
            "trending",
            SOCIAL_HOME_HANDLERS["social.home"],
          ),
        }
      : PRIVATE_HANDLERS,
  );
  const handle = createBackendApi({
    keys: partnerKeyReader,
    recognition,
    redis,
    namespace: config.namespace,
    extraNamespaces: config.extraSites.map((site) => site.namespace),
    subjectPepper: config.runtime.subjectPepper,
    handlers: (limiter) => createPartnerV1Handlers(limiter, effectHttp.handler),
    operators: ({ login }) =>
      createBackendOperators({ ...config.runtime, localRun: config.localRun }, login),
  });

  const runtime = createBackendServer({
    ...config,
    adminToken: config.runtime.adminToken,
    cronSecret: config.runtime.cronSecret,
    redis,
    privateReplayRedis,
    handle,
    preparePartner: handle.preparePartner,
    privateApi: {
      siteOrigin: config.runtime.siteOrigin,
      extraSites: config.extraSites,
      handle: privateHttp.handle,
    },
    cronApi: { handle: cronHttp.handler },
    analyticsOverview:
      config.analyticsOverviewToken && analyticsHttp
        ? {
            token: config.analyticsOverviewToken,
            handle: analyticsHttp.handler,
          }
        : undefined,
    async ready() {
      await Promise.all([
        redis.execute(["PING"]),
        privateReplayRedis.execute(["PING"]),
        partnerVerifierPool().query("SELECT 1"),
      ]);
      // Throws while there is no coin list, so no request is answered.
      coinCatalog();
      return true;
    },
  });

  const workerScope = Effect.runSync(Scope.make("parallel"));
  Effect.runSync(
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => recognition.startRecovery()),
        (stop) => Effect.promise(stop),
      );
      const coins = yield* Effect.acquireRelease(
        Effect.sync(() => startApiListedCoins({ redis, namespace: config.namespace })),
        (coins) => Effect.sync(() => coins.stop()),
      );
      // What these publish is shared by every process, so they start with the coin list in hand.
      yield* Effect.promise(() => coins.ready).pipe(
        Effect.andThen(
          startHomeRankPublisher(
            redis,
            config.namespace,
            config.homeRankEnabled,
            config.homeRankWindow,
            devHomeSource?.readRank,
            devHomeSource ? 5_000 : undefined,
          ),
        ),
        Effect.andThen(
          startHomeLanesPublisher(
            redis,
            config.namespace,
            config.homeLanesEnabled,
            devHomeSource?.readLanes,
            devHomeSource !== undefined,
          ),
        ),
        Effect.forkScoped,
      );
    }).pipe(Scope.provide(workerScope)),
  );
  logBackendListening("api");
  let draining = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (draining) {
        return;
      }
      draining = true;
      const deadline = setTimeout(() => process.exit(1), runtime.drainTimeoutMs).unref();
      void Promise.all([
        runtime.drain(),
        Effect.runPromise(Scope.close(workerScope, Exit.void)),
      ]).then(async () => {
        await Promise.all([
          endPartnerVerifierPool(),
          devHomeSource?.close(),
          effectHttp.dispose(),
          cronHttp.dispose(),
          analyticsHttp ? analyticsHttp.dispose() : undefined,
          privateHttp.dispose(),
          handle.dispose(),
        ]);
        clearTimeout(deadline);
        redis.close();
        privateReplayRedis.close();
        configuredRedis("cache")?.close();
        process.exit(0);
      });
    });
  }
}
