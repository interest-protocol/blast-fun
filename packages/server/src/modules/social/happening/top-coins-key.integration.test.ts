import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { TOP_COINS_SQL } from "@blast/server/modules/social/happening/top-coins.ts";
import { seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { CLOCK, MARKET_CHECKPOINT, NOW, PER_COIN_SQL, SMALL_SCALE, coin, sale, seedTopCoins } from "../../../../test/fixtures/modules/social/top-coins.ts";

/** The same query grouping by each coin's full type instead of its row number. */
const NARROW_KEY = "row_number() OVER () AS coin_key";
const TEXT_KEY_SQL = TOP_COINS_SQL.replace(NARROW_KEY, "coin_type AS coin_key");

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test("narrow Top coins aggregation keys preserve exact results as the replica role", {
  skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set",
  timeout: 120_000,
}, async () => {
  assert.ok(TOP_COINS_SQL.includes(NARROW_KEY));
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), {
    max: 1, connectionTimeoutMs: 5000, idleInTransactionMs: 5000, idleTimeoutMs: 1000, lockTimeoutMs: 2000, statementTimeoutMs: 60_000,
  }, "top-coins-key-test");
  const values = [CLOCK, NOW, MARKET_CHECKPOINT];
  const read = async (sql: string) => (await replica.query(sql, values)).rows.sort((a, b) => a.coin_type.localeCompare(b.coin_type));
  try {
    await seedTopCoins(admin);
    await seedChainRead(admin, {
      presales: [{ ...sale(67), quote_type: CREATE_TEST_SUI_QUOTE_TYPE, quote_symbol: "TEST SUI" }],
      prices: [{ coin_type: coin(67), usd_price: "2", as_of_ms: NOW, source: "pool" }],
    });
    const plans: Record<string, unknown> = {};
    for (const size of ["many", "one"]) {
      if (size === "one") await admin.query("UPDATE blast_infra_fixture.prices SET usd_price = 0 WHERE coin_type <> $1", [coin(0)]);
      const reference = await read(PER_COIN_SQL);
      assert.equal(reference.length, size === "many" ? 65 : 1, "fresh positive public coins, plus SUI while it has a price");
      assert.ok(!reference.some((row) => row.coin_type === coin(67)));
      assert.deepEqual(await read(TEXT_KEY_SQL), reference);
      assert.deepEqual(await read(TOP_COINS_SQL), reference);
      for (let run = 0; run < 3; run++) {
        const variants = [["text_key", TEXT_KEY_SQL], ["coin_key", TOP_COINS_SQL]];
        if (run % 2) variants.reverse();
        for (const [name, sql] of variants) {
          const result = await replica.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, values);
          plans[`${size}_${name}_${run}`] = result.rows[0]["QUERY PLAN"][0];
        }
      }
    }
    if (process.env.TOP_COINS_PLAN_OUTPUT) await writeFile(process.env.TOP_COINS_PLAN_OUTPUT, JSON.stringify({ fixture: SMALL_SCALE, plans }, null, 2) + "\n");
  } finally {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  }
});
