import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { isSocialEnabled } from "@blast/core/lib/social-flag.ts";
import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import {
  APP_HOME_ROUTE,
  DEV_HOME_BOARD_MAX_BYTES,
  isLiveLaunchesBoard,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { SOCIAL_HOME_ROUTE, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeRankWindow } from "@blast/core/modules/social/contracts/home-rank.ts";
import {
  HOME_TRENDING_SEED_QUERY,
  trendingSeedVariant,
} from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import { promotedSpotsRead } from "@blast/server/config/runtime-config.ts";
import { appHomeBaseReads, readAppHome } from "@blast/server/modules/social/home/app-home.ts";
import { boundedTransactionRead } from "@blast/server/modules/social/home/bounded-read.ts";
import { readHomeTerms } from "@blast/server/modules/social/home/runtime.ts";
import { createHolderHealthHold } from "@blast/server/modules/social/home/trader-stats.ts";
import { socialPortfolioDatabase } from "@blast/server/modules/social/portfolio/runtime.ts";
import {
  readTrackedPoolLaunches,
  readTrackedPoolMarket,
} from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import {
  readTrendingSeeds,
  readHomeDiscoverBase,
  type HomeReadContext,
} from "@blast/server/modules/social/home/coins.ts";
import { readDiscoverRankSource } from "@blast/server/modules/social/home/discover-shadow.ts";
import { devHomeBoardKey } from "@blast/server/modules/social/home/lanes-publisher.ts";
import { devTrendingSeedKey } from "@blast/server/modules/social/home/rank-publisher.ts";
import { sharedSocialRouteKit } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import type { PrivateContext, PrivateHandler } from "@blast/server/private/handler.ts";

type Environment = Readonly<Record<string, string | undefined>>;
const TRENDING_SEED_INTERVAL_MS = 10_000;
const TRENDING_SEED_BUDGET_MS = 1_200;
const MAX_RANK_BEFORE_SEED_MS = 3_500;

export function withDevHomeSnapshot(
  redis: RedisCommands,
  namespace: string,
  board: "launches" | "trending",
  fallback: PrivateHandler,
): PrivateHandler {
  const name = board === "launches" ? APP_HOME_ROUTE : SOCIAL_HOME_ROUTE;
  const liveBoard = sharedSocialRouteKit().route(
    { name, auth: "none", bucket: "social_read", cache: "private" },
    async (ctx) => {
      if (!isSocialEnabled() || !ctx.trading) {
        throw new SocialRouteError("service_unavailable");
      }
      const seed = board === "trending" ? trendingSeedVariant(new URL(ctx.request.url)) : null;
      if (board === "trending" && !seed) {
        throw new SocialRouteError("service_unavailable");
      }
      const key = seed
        ? devTrendingSeedKey(namespace, seed.recentVolume, seed.hideZeroTrades)
        : devHomeBoardKey(namespace);
      const value = await redis.execute(["GETRANGE", key, "0", String(DEV_HOME_BOARD_MAX_BYTES)]);
      if (
        typeof value !== "string" ||
        !value ||
        Buffer.byteLength(value) > DEV_HOME_BOARD_MAX_BYTES
      ) {
        throw new SocialRouteError("service_unavailable");
      }
      return new Response(ctx.request.method === "HEAD" ? null : value, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
          "X-Request-ID": ctx.requestId,
          "X-Blast-Home-Source": "publisher",
        },
      });
    },
  );
  return (request, context) =>
    servesDevHomeSnapshot(board, new URL(request.url), context.proof, namespace)
      ? liveBoard(request, context.client)
      : fallback(request, context);
}

/**
 * Whether a read gets the published board rather than this API's own read. Server renders get both
 * boards. The web relay also sends the browser's Launches reads here first (`relay.ts`), so a refresh
 * shows the board the first frame and the live lanes show; a miss falls back in the relay.
 */
export function servesDevHomeSnapshot(
  board: "launches" | "trending",
  url: URL,
  proof: Pick<PrivateContext["proof"], "purpose" | "namespace" | "siteOrigin">,
  namespace: string,
): boolean {
  const matches =
    board === "launches"
      ? isLiveLaunchesBoard(url)
      : trendingSeedVariant(url) !== null;
  const allowedPurpose =
    proof.purpose === "ssr-read" || (board === "launches" && proof.purpose === "browser");
  return (
    allowedPurpose &&
    proof.namespace === namespace &&
    proof.siteOrigin === "https://dev.blast.fun" &&
    matches
  );
}

export function devHomePublisherUrl(environment: Environment): URL | undefined {
  const raw = environment.BLAST_DEV_HOME_PUBLISHER_DATABASE_URL;
  if (!raw) {
    return undefined;
  }
  const identity = deploymentIdentity(environment);
  if (identity.target !== "dev" || identity.branch !== "dev") {
    throw new Error("The shared Home publisher read source requires the Dev deployment.");
  }
  const url = URL.parse(raw);
  if (
    !url ||
    url.protocol !== "postgresql:" ||
    url.username !== "blast_reader" ||
    !url.password ||
    url.searchParams.get("sslmode") !== "verify-full" ||
    [...url.searchParams.keys()].some((key) => key !== "sslmode") ||
    url.searchParams.getAll("sslmode").length !== 1
  ) {
    throw new Error("The Dev Home publisher requires a TLS-verified blast_reader URL.");
  }
  // The driver applies this default at connection startup, before any work.
  url.searchParams.set("options", "-c default_transaction_read_only=on");
  return url;
}

/** A pass that finds the one publisher connection busy. */
export class PublisherBusyError extends Error {
  override readonly name = "PublisherBusy";
}

/** How long a pass waits for the running one before it is skipped: a short pass ahead never costs a whole tick. */
export const PUBLISHER_PASS_WAIT_MS = 500;

/** The publisher connection's statement timeout: the longest an aborted pass's statement can still run. */
export const PUBLISHER_STATEMENT_TIMEOUT_MS = 2_500;

/** Room for the server to cancel the statement and tear down its socket once the statement timeout fires. */
const PUBLISHER_TEARDOWN_MS = 250;

/**
 * Runs one pass at a time on the single publisher connection. A pass that finds it busy waits briefly for the
 * running one, then is skipped and counted, instead of queueing on the pool, timing out, and making the pass
 * behind it late as well. The wait also shifts a skipped pass's next tick, so a slow pass cannot keep landing
 * on the same busy half of the other's period.
 *
 * An aborted pass destroys its client at once, but the server may run its statement on until the statement
 * timeout. The gate stays shut for that long, so the next pass never opens a second server connection on the
 * pool of one while the first still works.
 */
export function onePassAtATime(
  waitMs = PUBLISHER_PASS_WAIT_MS,
  settleMs = PUBLISHER_STATEMENT_TIMEOUT_MS + PUBLISHER_TEARDOWN_MS,
) {
  type Running = { pass: string; done: Promise<void> };
  let running: Running | null = null;
  const release = (pass: Running) => {
    if (running === pass) {
      running = null;
    }
  };
  const settled = (signal: AbortSignal | undefined) =>
    signal?.aborted
      ? new Promise<void>((resolve) => setTimeout(resolve, settleMs).unref())
      : undefined;
  return async <Value>(
    pass: string,
    run: () => Promise<Value>,
    signal?: AbortSignal,
    /** After a pass that succeeds, a wait the gate still owes (a step inside it that aborted). */
    hold?: () => Promise<void> | undefined,
  ): Promise<Value> => {
    if (running !== null) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        running.done,
        new Promise((resolve) => (timer = setTimeout(resolve, waitMs))),
      ]);
      clearTimeout(timer);
    }
    if (running !== null) {
      observeMetric("social.home.publisher_skip", { pass, busy: running.pass });
      throw new PublisherBusyError(
        `${pass} skipped: ${running.pass} still holds the publisher connection`,
      );
    }
    const done = run();
    // The gate opens before anyone waiting on `done` resumes, so a waiter always sees it free.
    const current: Running = {
      pass,
      done: done.then(
        async () => {
          // The gate's promise never rejects: a pass waiting on it must not fail for this one's hold.
          await Promise.resolve()
            .then(() => hold?.())
            .catch(() => undefined);
          release(current);
        },
        async () => {
          await settled(signal);
          release(current);
        },
      ),
    };
    running = current;
    return done;
  };
}

const PUBLISHER_POOL_SETTINGS = {
  max: 1,
  connectionTimeoutMs: 1_500,
  idleTimeoutMs: 8_000,
  idleInTransactionMs: 4_000,
  lockTimeoutMs: 300,
  statementTimeoutMs: PUBLISHER_STATEMENT_TIMEOUT_MS,
};

/** The seed's optional holder read uses the publisher's replica on a separate connection. */
export function openDevTrendingSeedReader(url: URL, createPool = createRuntimePool) {
  // The Dev API's ordinary replica and hold belong to the separate Dev database.
  const holderHealth = createHolderHealthHold({ maxReads: PUBLISHER_POOL_SETTINGS.max });
  const pool = createPool(url.href, PUBLISHER_POOL_SETTINGS, "blast-dev-home-publisher-holders");
  const boundedRead = boundedTransactionRead(() => pool, "social.home.dev_seed_bounded_read");
  return {
    context: (context: HomeReadContext) => ({
      ...context,
      includePresales: true,
      includeTraderStats: true,
      includePastLine: true,
      boundedRead,
      holderHealth,
    }),
    close: () => pool.end(),
  };
}

/** The two Dev publishers share the rank and lanes connection. */
export function openDevHomePublisherSource(url: URL | undefined, createPool = createRuntimePool) {
  if (!url) {
    return undefined;
  }
  const pool = createPool(url.href, PUBLISHER_POOL_SETTINGS, "blast-dev-home-publisher");
  let seedReader: ReturnType<typeof openDevTrendingSeedReader>;
  try {
    seedReader = openDevTrendingSeedReader(url, createPool);
  } catch (error) {
    void pool
      .end()
      .catch((closeError: unknown) =>
        observeMetric("social.home.publisher_close", { error: errorLabel(closeError) }),
      );
    throw error;
  }
  // The same sources as the public route: without the tracked pools' market, DEX-pool coins have no market cap.
  const context = (signal: AbortSignal): HomeReadContext => ({
    nowMs: Date.now(),
    hiddenKinds: [],
    terms: readHomeTerms,
    trackedPoolMarket: readTrackedPoolMarket,
    trackedPoolLaunches: readTrackedPoolLaunches,
    signal,
    includeMobileMarket: true,
    includeLiveInputs: true,
    includeRollingChange: true,
    includeDexVolume: true,
    includeDexSwaps: true,
    includeDexSides: true,
    includeCurve: true,
    includeRecentBuys: true,
    includeRecentBuyUsd: true,
    includePresales: false,
    includePostQuantum: true,
    includeLiveMetrics: true,
    includeRecentVolume: true,
  });
  // The tracked pools' market is a cached read on the API's own pool: warm it before a transaction opens, so a
  // cold load never holds the publisher's transaction idle past its limit. A failure leaves the read without it.
  const warmTrackedMarket = () =>
    Promise.race([
      readTrackedPoolMarket().catch(() => undefined),
      // A hung load must not eat the pass's budget: the read inside then waits on the same cached load.
      new Promise((resolve) => setTimeout(resolve, 1_500).unref()),
    ]);
  let nextTrendingSeedAt = 0;
  // An aborted Trending seed's statement may still run: the rank pass returns its rank at once, and the gate
  // waits this out before the next pass may open the connection.
  let seedSettling: Promise<void> | undefined;
  const takeSeedSettling = () => {
    const settling = seedSettling;
    seedSettling = undefined;
    return settling;
  };
  const onePass = onePassAtATime();
  return {
    async readRank(signal: AbortSignal, window: HomeRankWindow) {
      await warmTrackedMarket();
      return onePass("rank", () => readRankPass(signal, window), signal, takeSeedSettling);
    },
    readLanes: async (window: HomeWindow) => {
      await warmTrackedMarket();
      const signal = AbortSignal.timeout(6_000);
      return onePass("lanes", () => readLanesPass(signal, window), signal);
    },
    async close() {
      await Promise.all([pool.end(), seedReader.close()]);
    },
  };

  async function readRankPass(signal: AbortSignal, window: HomeRankWindow) {
    // A slow holder read serves held rows or drops only the trader stats.
    // Rank and its HTTP seed share this cut. Leave Launches and replicas
    // without migration 0219 on their existing no-promotion read.
    const read = seedReader.context({ ...context(signal), includePromoted: promotedSpotsRead() });
    const started = performance.now();
    const seedTrending =
      window === HOME_TRENDING_SEED_QUERY.window && started >= nextTrendingSeedAt;
    const { source, base } = await withTransaction(
      pool,
      async (tx) => {
        const replica = tx.forModule("social");
        const base = await readHomeDiscoverBase(
          replica,
          window,
          HOME_TRENDING_SEED_QUERY.stage,
          read,
        );
        const source = await readDiscoverRankSource(replica, read, 1, window, {
          sharedBase: base,
          seedTrending,
          includeFiltered: window === "24h",
        });
        return { source, base };
      },
      {
        isolationLevel: "REPEATABLE READ",
        label: "social.home.dev_rank",
        signal,
      },
    );
    if (!seedTrending || performance.now() - started > MAX_RANK_BEFORE_SEED_MS) {
      return source;
    }

    // Reuse the ranked cut and the single reader pool. A detail query that
    // times out can roll back independently of the already-read live rank.
    nextTrendingSeedAt = performance.now() + TRENDING_SEED_INTERVAL_MS;
    const seedSignal = AbortSignal.any([signal, AbortSignal.timeout(TRENDING_SEED_BUDGET_MS)]);
    const seeds = await withTransaction(
      pool,
      (tx) =>
        readTrendingSeeds(
          tx.forModule("social"),
          HOME_TRENDING_SEED_QUERY,
          { ...read, signal: seedSignal },
          base,
        ),
      {
        isolationLevel: "REPEATABLE READ",
        label: "social.home.dev_trending_seed",
        signal: seedSignal,
        timeouts: { statementTimeoutMs: TRENDING_SEED_BUDGET_MS },
      },
    ).catch((error: unknown) => {
      observeMetric("social.home.trending_seed", { outcome: "failed", error: errorLabel(error) });
      // An aborted seed destroyed its client while its statement may still run until its own timeout.
      if (seedSignal.aborted) {
        seedSettling = new Promise((resolve) =>
          setTimeout(resolve, TRENDING_SEED_BUDGET_MS + PUBLISHER_TEARDOWN_MS).unref(),
        );
      }
      return null;
    });
    return seeds ? { ...source, ...seeds } : source;
  }

  function readLanesPass(signal: AbortSignal, window: HomeWindow) {
    return withTransaction(
      pool,
      async (tx) => {
        const replica = tx.forModule("social");
        const read = context(signal);
        const reads = appHomeBaseReads(read);
        const fresh = await readHomeDiscoverBase(replica, window, ...reads.new);
        const graduating = await readHomeDiscoverBase(replica, window, ...reads.graduating);
        const all = await readHomeDiscoverBase(replica, window, ...reads.all);
        // The creators' own links come from their launch drafts, read through the replica's published-links view
        // (0180) in this same transaction, so they reach the first paint. The primary still serves the creators'
        // X follower counts, as on the public route (`readAppHomeCreators`).
        return readAppHome(
          { replica, primary: socialPortfolioDatabase(), draftLinks: "replica_view" },
          window,
          read,
          {
            new: fresh,
            graduating,
            all,
          },
        );
      },
      { isolationLevel: "REPEATABLE READ", label: "social.home.dev_lanes", signal },
    );
  }
}
