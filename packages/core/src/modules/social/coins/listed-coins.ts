import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { CoinCatalogInvalid, installCoinCatalog, installedCoinCatalog, withoutWrongCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

/** How often a process asks. A process on the copy (`database: null`) hears of a new coin up to two such times later. */
export const LISTED_COINS_REFRESH_MS = 60_000;
/** A process with no list yet asks again soon, then less often, up to once a minute. */
const FIRST_RETRY_MS = 2_000;
/** About forty times today's list. */
const COPY_MAX_BYTES = 1_000_000;

/**
 * The whole row, so a column blast-infra adds later also reaches the copy that a newer build may read.
 *
 * `revision` puts the answers of one database in order. It grows with the first transaction an answer does not know;
 * between two answers with the same one, the later has fewer unfinished transactions before it. Read it on the primary: a
 * replica does not name its unfinished transactions. The order holds below 10,000 of them, more than a server has room for.
 */
const LISTED_COINS_SQL = `SELECT to_jsonb(l) AS coin, seen.revision
  FROM chain_read_v1.listed_coins l CROSS JOIN (
    SELECT (pg_snapshot_xmax(answer)::text::numeric * 10000 - least((SELECT count(*) FROM pg_snapshot_xip(answer)), 9999))::text AS revision
    FROM pg_current_snapshot() AS answer) seen`;

export const listedCoinsCopyKey = (namespace: string) => `${namespace}:coins:listed:v1`;

/** A database that took another one's place may count from a lower number. Its writers wait this long, then the old number is gone. */
const REVISION_KEPT_SECONDS = 3_600;

/** A process that read the list, stalled, and writes only now must not put its old list over a corrected one. */
const writeUnlessOlder = redisScript(`
  local held = redis.call('GET', KEYS[2])
  if held and tonumber(held) > tonumber(ARGV[1]) then return 0 end
  redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2])
  redis.call('SET', KEYS[1], ARGV[3])
  return 1
`);

export type ListedCoinsDependencies = Readonly<{
  /** blast-infra's published views, on the primary; null in a process without a database, which then lives on the copy. */
  database: (() => ReadableDatabase) | null;
  /** The last good list, for a process that starts while the database does not answer. */
  copy?: Readonly<{ redis: RedisCommands; namespace: string }>;
}>;

/**
 * Reads the coin list into this process's catalog. A pass that brings no usable list leaves the last good one in place,
 * whatever its age; an empty answer is such a pass. There is no list in the code to fall back to: a process that has none
 * and finds no copy takes the refused list without its wrong coins.
 */
export function createListedCoins({ database, copy }: ListedCoinsDependencies) {
  let databaseAnswered = false;
  /** The last list that was refused, from the database or, without one, from the copy. */
  let refused: unknown;

  function install(list: unknown, fromCopy: boolean): void {
    try {
      installCoinCatalog(list, { fromCopy });
    } catch (error) {
      if (Array.isArray(list) && list.length) refused ??= list;
      throw error;
    }
  }

  async function readDatabase(source: () => ReadableDatabase): Promise<void> {
    const { rows } = await source().read<{ coin: unknown; revision: string }>(LISTED_COINS_SQL);
    const list = rows.map((row) => row.coin);
    install(list, false);
    databaseAnswered = true;
    // An empty answer was refused above, so there is a first row.
    if (copy) await writeCopy(copy, JSON.stringify(list), rows[0]!.revision).catch((error: unknown) => failed("copy_write", error));
  }

  async function writeCopy({ redis, namespace }: NonNullable<typeof copy>, json: string, revision: string): Promise<void> {
    // A reader takes no more than this, so a longer copy would replace a good one with half a list.
    if (Buffer.byteLength(json) > COPY_MAX_BYTES) throw new Error("The coin list is too long for its copy.");
    const key = listedCoinsCopyKey(namespace);
    const written = await writeUnlessOlder(redis, [key, `${key}:revision`], [revision, String(REVISION_KEPT_SECONDS), json]);
    if (written === 0) observeMetric("social.listed_coins", { source: "copy_write", outcome: "older" });
  }

  async function readCopy({ redis, namespace }: NonNullable<typeof copy>): Promise<void> {
    const json = await redis.execute(["GETRANGE", listedCoinsCopyKey(namespace), "0", String(COPY_MAX_BYTES - 1)]);
    install(typeof json === "string" && json ? JSON.parse(json) : [], true);
  }

  return {
    async refresh(): Promise<void> {
      refused = undefined;
      if (database) {
        try {
          return await readDatabase(database);
        } catch (error) {
          failed("database", error);
          // The copy may be older than what the database has said. Until then this process follows the copy.
          if (databaseAnswered) return;
        }
      }
      if (copy) await readCopy(copy).catch((error: unknown) => failed("copy", error));
      if (installedCoinCatalog() || refused === undefined) return;
      try {
        const { rows, wrong } = withoutWrongCoins(refused);
        // As from a copy: it fixes no number, and the next good answer replaces it.
        installCoinCatalog(rows, { fromCopy: true, partial: true });
        observeMetric("social.listed_coins", { source: "refused_list", outcome: "coins_left_out", count: wrong.length, reason: wrong.join("; ").slice(0, 500) });
      } catch (error) {
        failed("refused_list", error);
      }
    },
  };
}

function failed(source: "database" | "copy" | "copy_write" | "refused_list" | "pass", error: unknown): void {
  observeMetric("social.listed_coins", { source, outcome: "failed", held: installedCoinCatalog() !== null, error: errorLabel(error), ...(error instanceof CoinCatalogInvalid && { reason: error.reason }) });
}

/** Keeps the list fresh for the life of a process. `ready` settles with the first good list. */
export function startListedCoins(coins: Pick<ReturnType<typeof createListedCoins>, "refresh">) {
  const { promise: ready, resolve } = Promise.withResolvers<void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryMs = FIRST_RETRY_MS;
  let stopped = false;
  const pass = async () => {
    // `refresh` reports its own failures; whatever else goes wrong must not end the loop.
    await coins.refresh().catch((error: unknown) => failed("pass", error));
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
