import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeRankWindow } from "@blast/core/modules/social/contracts/home-rank.ts";
import { readAppHome } from "@blast/server/modules/social/home/app-home.ts";
import { APP_GRADUATING_BASE, readHomeDiscoverBase, type HomeReadContext } from "@blast/server/modules/social/home/coins.ts";
import { readDiscoverRankSource } from "@blast/server/modules/social/home/discover-shadow.ts";

type Environment = Readonly<Record<string, string | undefined>>;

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
  if (!url || url.protocol !== "postgresql:" || url.username !== "blast_reader" || !url.password ||
    url.searchParams.get("sslmode") !== "verify-full" || [...url.searchParams.keys()].some((key) => key !== "sslmode") ||
    url.searchParams.getAll("sslmode").length !== 1) {
    throw new Error("The Dev Home publisher requires a TLS-verified blast_reader URL.");
  }
  // The driver applies this default at connection startup, before any work.
  url.searchParams.set("options", "-c default_transaction_read_only=on");
  return url;
}

/** Only the two Dev publishers share this connection. The API's route pools are separate. */
export function openDevHomePublisherSource(url: URL | undefined) {
  if (!url) {
    return undefined;
  }
  const pool = createRuntimePool(url.href, {
    max: 1,
    connectionTimeoutMs: 1_500,
    idleTimeoutMs: 8_000,
    idleInTransactionMs: 4_000,
    lockTimeoutMs: 300,
    statementTimeoutMs: 2_500,
  }, "blast-dev-home-publisher");
  const context = (signal: AbortSignal): HomeReadContext => ({
    nowMs: Date.now(), hiddenKinds: [], terms: null, signal,
    includeMobileMarket: true, includeLiveInputs: true, includeRollingChange: true,
    includeDexVolume: true, includeDexSwaps: true, includeDexSides: true, includeCurve: true,
    includeRecentBuys: true, includeRecentBuyUsd: true, includePresales: false, includeLiveMetrics: true, includeRecentVolume: true,
  });
  return {
    readRank: (signal: AbortSignal, window: HomeRankWindow) =>
      withTransaction(pool, (tx) => readDiscoverRankSource(tx.forModule("social"), context(signal), 1, window), {
        isolationLevel: "REPEATABLE READ", label: "social.home.dev_rank", signal,
      }),
    readLanes: (window: HomeWindow) => {
      const signal = AbortSignal.timeout(6_000);
      return withTransaction(pool, async (tx) => {
        const replica = tx.forModule("social");
        const read = context(signal);
        const fresh = await readHomeDiscoverBase(replica, window, "new", read);
        const graduating = await readHomeDiscoverBase(replica, window, APP_GRADUATING_BASE, read);
        const all = await readHomeDiscoverBase(replica, window, "all", read);
        return readAppHome({ replica }, window, read, { new: fresh, graduating, all });
      }, { isolationLevel: "REPEATABLE READ", label: "social.home.dev_lanes", signal });
    },
    close: () => pool.end(),
  };
}
