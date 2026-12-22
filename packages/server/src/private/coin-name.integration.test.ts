import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { configuredRedis } from "@blast/core/lib/redis.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-sdk/deployments";
import { urlAs } from "../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../core/test/fixtures/modules/database/template.ts";
import { installRuntimeConfig } from "../../test/fixtures/config/runtime-config.ts";
import { assignCoinName } from "../modules/social/coin-names/orders.ts";
import { COIN_NAME_HANDLERS } from "./coin-name.ts";

const redisUrl = process.env.BLAST_TEST_REDIS_URL;
const COIN = `0x${"e5".repeat(32)}::x69::X69`;

/** The handler production serves, with nothing replaced: the web role, the shared cache and its lifetime. */
test("the served name read answers from the database through the shared cache", {
  skip: redisUrl && process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "needs a disposable Postgres and Valkey",
}, async (t) => {
  const database = await freshTestDatabase();
  const config = installRuntimeConfig({
    BLAST_COIN_NAMES_READ: "1",
    BLAST_COIN_NAME_TREASURY: undefined,
    BLAST_CACHE_REDIS_URL: redisUrl,
    BLAST_REDIS_NAMESPACE: `coin-name:${randomUUID()}`,
    DATABASE_URL: urlAs(database.url, "blast_web"),
    // Only names the cache's namespace; names are read from the primary.
    DATABASE_REPLICA_URL: urlAs(database.url, "blast_replica"),
    BLAST_DEPLOYMENT_FINGERPRINT: deploymentFingerprint(BLAST_DEPLOYMENTS.mainnet!),
  });
  t.after(async () => {
    configuredRedis("cache")?.close();
    await primaryPool().end();
    await database.drop();
  });

  // Without both, the factory falls back to a reader that accepts any lifetime and this test would prove nothing.
  assert.ok(config.publicReadNamespaces);
  assert.ok(configuredRedis("cache"));

  const read = async (key: string) => {
    const response = await COIN_NAME_HANDLERS["launchpad.coin-name.read"](
      new Request(`https://blast.test/api/launchpad/coin-names/${encodeURIComponent(key)}`),
    );
    return { status: response.status, body: await response.json() };
  };
  assert.deepEqual(await read("free"), { status: 200, body: { offer: null, name: null } });

  const granted = await withTransaction(primaryPool(), (transaction) => assignCoinName(transaction.forModule("launchpad-coin-names"), {
    name: "x69", coinKey: COIN, owner: `0x${"a1".repeat(32)}`, days: 365, assignedBy: "test", now: new Date(),
  }), { label: "coin-name-read-test" });
  assert.equal(granted.status, "granted");
  for (const key of ["x69", COIN, "x69"]) {
    const { status, body } = await read(key);
    assert.equal(status, 200);
    assert.equal(body.name?.name, "x69");
    assert.equal(body.name?.coin_key, COIN);
  }
});
