import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { installCoinCatalog, installedCoinCatalog, LISTED_COINS_PATH, type ListedCoinsResponse } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

/** A coin added to blast-infra's list reaches every process within this time. */
export const LISTED_COINS_REFRESH_MS = 60_000;
/** A process with no list yet asks again soon, then less often, up to once a minute. */
const FIRST_RETRY_MS = 2_000;
/** About forty times today's list. */
const COPY_MAX_BYTES = 1_000_000;

/** The whole row, so a column blast-infra adds later also reaches the copy that a newer build may read. */
const LISTED_COINS_SQL = "SELECT to_jsonb(l) AS coin FROM chain_read_v1.listed_coins l";

export const listedCoinsCopyKey = (namespace: string) => `${namespace}:coins:listed:v1`;

export type ListedCoinsDependencies = Readonly<{
  /** blast-infra's published views; null in a process without a database, which then lives on the copy. */
  database: (() => ReadableDatabase) | null;
  /** The last good list, for a process that starts while the database does not answer. */
  copy?: Readonly<{ redis: RedisCommands; namespace: string }>;
}>;

/**
 * Reads the coin list into this process's catalog. A pass that brings no usable list leaves the last good one in place,
 * whatever its age; an empty answer is such a pass. There is no list in the code to fall back to.
 */
export function createListedCoins({ database, copy }: ListedCoinsDependencies) {
  async function readDatabase(source: () => ReadableDatabase): Promise<void> {
    const { rows } = await source().read(LISTED_COINS_SQL);
    const list = (rows as readonly { coin: unknown }[]).map((row) => row.coin);
    installCoinCatalog(list);
    if (!copy) return;
    await copy.redis.execute(["SET", listedCoinsCopyKey(copy.namespace), JSON.stringify(list)])
      .catch((error: unknown) => failed("copy_write", error));
  }

  async function readCopy({ redis, namespace }: NonNullable<typeof copy>): Promise<void> {
    const json = await redis.execute(["GETRANGE", listedCoinsCopyKey(namespace), "0", String(COPY_MAX_BYTES)]);
    installCoinCatalog(typeof json === "string" && json ? JSON.parse(json) : []);
  }

  return {
    async refresh(): Promise<void> {
      if (database) {
        try {
          return await readDatabase(database);
        } catch (error) {
          failed("database", error);
          if (installedCoinCatalog()) return;
        }
      }
      if (copy) await readCopy(copy).catch((error: unknown) => failed("copy", error));
    },
  };
}

function failed(source: "database" | "copy" | "copy_write", error: unknown): void {
  observeMetric("social.listed_coins", { source, outcome: "failed", held: installedCoinCatalog() !== null, error: errorLabel(error) });
}

/** Keeps the list fresh for the life of a process. `ready` settles with the first good list. */
export function startListedCoins(coins: Pick<ReturnType<typeof createListedCoins>, "refresh">) {
  const { promise: ready, resolve } = Promise.withResolvers<void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryMs = FIRST_RETRY_MS;
  let stopped = false;
  const pass = async () => {
    await coins.refresh();
    if (stopped) return;
    let waitMs = LISTED_COINS_REFRESH_MS;
    if (installedCoinCatalog()) {
      resolve();
    } else {
      waitMs = retryMs;
      retryMs = Math.min(retryMs * 2, LISTED_COINS_REFRESH_MS);
    }
    timer = setTimeout(() => void pass(), waitMs);
  };
  void pass();
  return {
    ready,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/** `GET /api/social/coins/listed`: the list this process works with. */
export function createListedCoinsRoute(kit: SocialRouteKit) {
  return kit.route({ name: `GET ${LISTED_COINS_PATH}`, auth: "none", cache: "private" }, async (ctx) => {
    const catalog = installedCoinCatalog();
    if (!catalog) throw new SocialRouteError("service_unavailable");
    return ctx.json({ coins: catalog.rows } satisfies ListedCoinsResponse);
  });
}
