import {
  recoverLaunchPayments,
  recoverSupersededPlans,
} from "@blast/server/modules/social/launch/runtime.ts";
import { signatureNodeCount } from "@blast/server/lib/sui-nodes.ts";
import { poolRegistrations } from "@blast/server/config/exact-pool.ts";
import { loginAdmissionGuard } from "@blast/server/operators/login-admission.ts";
import { configuredRedis } from "@blast/core/lib/redis.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import {
  endPartnerVerifierPool,
  partnerVerifierPool,
  primaryPool,
} from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { launchAssetStore } from "@blast/server/modules/launch-assets/store.ts";
import {
  appPadHome,
  marketUpstream,
} from "@blast/server/modules/launchpad-market/shared-runtime.ts";
import { runCleanup } from "@blast/server/modules/mission-control/maintenance/service.ts";
import { configuredPartnerRecognition } from "@blast/server/modules/partner-api-keys/recognition.ts";
import { partnerKeyReader } from "@blast/server/modules/partner-api-keys/repository.ts";
import { readDashboardAnalytics } from "@blast/server/modules/partner-api/v1/dashboard-analytics.ts";
import { createPartnerV1Handlers } from "@blast/server/modules/partner-api/v1/handlers.ts";
import { drainRetiredLaunchMedia } from "@blast/server/modules/social/launch/media.ts";
import { settleUnansweredBuys } from "@blast/server/modules/social/commit/settle-unanswered-buys.ts";
import { settleUnansweredPayments } from "@blast/server/modules/social/promotions/settle-unanswered.ts";
import { keepAppTrendingReady } from "@blast/server/modules/social/app-trending/runtime.ts";
import { outsideData } from "@blast/server/modules/social/outside-data/runtime.ts";
import { startApiListedCoins } from "@blast/server/modules/social/coins/runtime.ts";
import { walletRefreshPass } from "@blast/server/modules/social/telegram/runtime.ts";
import { PRIVATE_HANDLERS } from "@blast/server/private/api.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { keepPadHomeReady, startHomePublisher, startTraderPnlPublisher } from "./home-publisher.ts";
import { keepOutsideDataReady } from "./outside-data.ts";
import { createBackendApi } from "./routing.ts";
import { createEffectHttp } from "./effect-http.ts";
import { createAnalyticsHttp } from "./analytics-http.ts";
import { createCronHttp } from "./cron-http.ts";
import { backendConfig } from "./config.ts";
import { createBackendOperators } from "./operators.ts";
import { createPrivateHttp } from "./private-http.ts";
import { logBackendListening, logSignatureNodes } from "../logging.ts";
import { createBackendServer } from "../server.ts";

export function startBackend() {
  const config = backendConfig();
  const redis = configuredRedis("quota")!;
  // Replay deadlines may retire this socket without retiring quota/classifier work.
  // Both connections still use the same durable Redis store and hash slot.
  const privateReplayRedis = configuredRedis("private-replay")!;
  const recognition = configuredPartnerRecognition(primaryPool());
  const padHome = appPadHome();
  const effectHttp = createEffectHttp({ upstream: marketUpstream, padHome: padHome.read });
  const cronHttp = createCronHttp(() => runCleanup(primaryPool()));
  const analyticsHttp =
    config.analyticsOverviewToken && createAnalyticsHttp(readDashboardAnalytics);
  const privateHttp = createPrivateHttp(PRIVATE_HANDLERS);
  const launchAssets = launchAssetStore(config.runtime.launchAssetBlobToken);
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
    authorizeLoginAdmission: loginAdmissionGuard(config.runtime.loginAdmissionToken),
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
      // No coin list yet, or an operator's pool that does not fit it: throws, so no request is answered.
      poolRegistrations();
      return true;
    },
  });

  const workerScope = Scope.makeUnsafe("parallel");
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
        Effect.andThen(startHomePublisher("rank", redis, config.namespace, config.homeRankEnabled)),
        Effect.andThen(
          startHomePublisher("lanes", redis, config.namespace, config.homeLanesEnabled),
        ),
        Effect.andThen(
          startTraderPnlPublisher(redis, config.namespace, config.homeTraderPnlEnabled),
        ),
        Effect.forkScoped,
      );
      if (config.padHomeEnabled) {
        yield* keepPadHomeReady(padHome);
        yield* Effect.promise(keepAppTrendingReady).pipe(
          Effect.andThen(Effect.sleep("5 seconds")),
          Effect.forever,
          Effect.forkScoped,
        );
      }
      if (config.outsideDataEnabled) {
        // Its large coins come from the coin list.
        yield* Effect.promise(() => coins.ready).pipe(
          Effect.andThen(Effect.suspend(() => keepOutsideDataReady(outsideData()))),
          Effect.forkScoped,
        );
      }
      const refresh = walletRefreshPass(config.runtime);
      if (refresh) {
        yield* Effect.promise(() =>
          refresh().catch(() => observeMetric("telegram_wallet_refresh_unavailable")),
        ).pipe(
          Effect.uninterruptible,
          Effect.andThen(Effect.sleep("1 second")),
          Effect.forever,
          Effect.forkScoped,
        );
      }
      if (config.runtime.launchPostQuantum) {
        yield* Effect.sleep("1 minute").pipe(
          Effect.andThen(
            Effect.promise(() =>
              recoverLaunchPayments().catch(() =>
                observeMetric("social.launch", {
                  operation: "prepayment_sweep",
                  outcome: "failed",
                }),
              ),
            ),
          ),
          Effect.forever,
          Effect.forkScoped,
        );
      }
      // Settles superseded launch digests; a no-op until a deployment and a node exist.
      yield* Effect.sleep("1 minute").pipe(
        Effect.andThen(
          Effect.promise(() =>
            recoverSupersededPlans().catch(() =>
              observeMetric("social.launch", {
                operation: "superseded_sweep",
                outcome: "failed",
              }),
            ),
          ),
        ),
        Effect.forever,
        Effect.forkScoped,
      );
      // Boosts and coin names whose payment never got its answer, long before a Sui node drops the transaction.
      yield* Effect.sleep("1 minute").pipe(
        Effect.andThen(
          Effect.promise(() =>
            settleUnansweredPayments().catch(() =>
              observeMetric("social.sale_payment", {
                operation: "unanswered_sweep",
                outcome: "failed",
              }),
            ),
          ),
        ),
        Effect.forever,
        Effect.forkScoped,
      );
      // Presale buys whose answer got lost: they count for their account, or stop holding back the next buy.
      yield* Effect.sleep("1 minute").pipe(
        Effect.andThen(
          Effect.promise(() =>
            settleUnansweredBuys().catch(() =>
              observeMetric("social.commit", {
                step: "unanswered_sweep",
                outcome: "failed",
              }),
            ),
          ),
        ),
        Effect.forever,
        Effect.forkScoped,
      );
      if (launchAssets) {
        const sweep = () =>
          drainRetiredLaunchMedia(
            {
              transaction: (run, options) =>
                withTransaction(
                  primaryPool(),
                  (transaction) => run(transaction.forModule("social"), transaction),
                  options,
                ),
            },
            launchAssets,
            launchAssets,
          );
        yield* Effect.sleep("1 minute").pipe(
          Effect.andThen(Effect.sync(() => runtime.scheduleLaunchMediaSweep(sweep))),
          Effect.forever,
          Effect.forkScoped,
        );
      }
    }).pipe(Scope.provide(workerScope)),
  );
  logBackendListening("api");
  logSignatureNodes(signatureNodeCount());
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
