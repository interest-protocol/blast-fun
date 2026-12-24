import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Pool } from "pg";
import { createRedisConnection } from "@blast/core/lib/redis.ts";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { clearCoinCatalog, coinCatalog, coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { urlAs } from "../../../../test/fixtures/modules/database/role-fixtures.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import { createListedCoins, listedCoinsCopyKey } from "./listed-coins.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const redisUrl = process.env.BLAST_TEST_REDIS_URL;
if (!databaseUrl || !redisUrl) throw new Error("This test needs MISSION_CONTROL_TEST_DATABASE_URL and BLAST_TEST_REDIS_URL.");
const admin = new Pool({ connectionString: databaseUrl });
const replica = new Pool({ connectionString: urlAs(databaseUrl, "blast_replica") });
const redis = createRedisConnection(redisUrl, "cache");
const views = () => autocommitReader(replica, "social");
const CENT = listedType("CENT");

before(() => redis.warm());
beforeEach(clearCoinCatalog);
after(() => {
  redis.close();
  return Promise.all([admin.end(), replica.end()]);
});

const setCentDecimals = (decimals: number) =>
  admin.query("UPDATE blast_infra_fixture.listed_coins SET decimals = $1 WHERE symbol = 'CENT'", [decimals]);

test("the view's own rows, numbers and pools included, are the list a reader's login gets", async () => {
  await createListedCoins({ database: views }).refresh();
  assert.deepEqual(coinCatalog().rows, LISTED_COIN_ROWS);
});

/** A reader that has the database's answer and stops there, until it may go on. */
function stalledReader() {
  const answered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const database = (): ReadableDatabase => ({
    read: async (...query: Parameters<ReadableDatabase["read"]>) => {
      const answer = await views().read(...query).catch((error: unknown): never => {
        answered.reject(error);
        throw error;
      });
      answered.resolve();
      await resume.promise;
      return answer;
    },
  }) as ReadableDatabase;
  return { database, answered: answered.promise, resume: resume.resolve };
}

test("a writer that read the list before a correction, and writes after it, leaves the corrected copy", async () => {
  const copy = { redis, namespace: "two-writers" };
  // Each writer and the hints service is a process of its own; here they share one, so each step starts with no list.
  const stalled = stalledReader();
  await setCentDecimals(6);
  const slowWriter = createListedCoins({ database: stalled.database, copy }).refresh();
  await stalled.answered;

  await setCentDecimals(2);
  await createListedCoins({ database: views, copy }).refresh();
  clearCoinCatalog();
  stalled.resume();
  await slowWriter;
  assert.equal(coreCoin(CENT)?.decimals, 6, "the slow writer itself did read the old list");

  clearCoinCatalog();
  const hints = createListedCoins({ database: null, copy });
  await hints.refresh();
  assert.equal(coreCoin(CENT)?.decimals, 2);

  // A later answer of the same writer is newer, and its copy counts again.
  await admin.query("UPDATE blast_infra_fixture.listed_coins SET name = 'Cent 2' WHERE symbol = 'CENT'");
  clearCoinCatalog();
  await createListedCoins({ database: views, copy }).refresh();
  assert.equal(JSON.parse(String(await redis.execute(["GET", listedCoinsCopyKey("two-writers")]))).find((row: { symbol: string }) => row.symbol === "CENT").name, "Cent 2");
});

test("a correction that a later transaction overtook is still newer than the list before it", async () => {
  const copy = { redis, namespace: "overtaken" };
  const stalled = stalledReader();
  await setCentDecimals(6);
  const correction = await admin.connect();
  let slowWriter: Promise<void>;
  try {
    await correction.query("BEGIN");
    await correction.query("UPDATE blast_infra_fixture.listed_coins SET decimals = 2 WHERE symbol = 'CENT'");
    // This one starts later and ends first: both answers below know the same last transaction.
    await admin.query("UPDATE blast_infra_fixture.listed_coins SET name = 'Leaf 2' WHERE symbol = 'LEAF'");
    slowWriter = createListedCoins({ database: stalled.database, copy }).refresh();
    await stalled.answered;
    await correction.query("COMMIT");
  } finally {
    correction.release();
  }

  await createListedCoins({ database: views, copy }).refresh();
  clearCoinCatalog();
  stalled.resume();
  await slowWriter;
  assert.equal(coreCoin(CENT)?.decimals, 6, "the slow writer itself did read the old list");
  clearCoinCatalog();
  await createListedCoins({ database: null, copy }).refresh();
  assert.equal(coreCoin(CENT)?.decimals, 2);
});

test("a database that counts from a lower number is heard once the old number is forgotten", async () => {
  const copy = { redis, namespace: "new-database" };
  const revision = `${listedCoinsCopyKey("new-database")}:revision`;
  await redis.execute(["SET", revision, "9007199254740991"]);
  await createListedCoins({ database: views, copy }).refresh();
  assert.equal(await redis.execute(["GET", listedCoinsCopyKey("new-database")]), null);

  await redis.execute(["DEL", revision]);
  await createListedCoins({ database: views, copy }).refresh();
  assert.notEqual(await redis.execute(["GET", listedCoinsCopyKey("new-database")]), null);
  const keptSeconds = Number(await redis.execute(["TTL", revision]));
  assert.ok(keptSeconds > 3_500 && keptSeconds <= 3_600, `kept for ${keptSeconds} s`);
  assert.equal(await redis.execute(["TTL", listedCoinsCopyKey("new-database")]), -1, "the copy itself never expires");
});
