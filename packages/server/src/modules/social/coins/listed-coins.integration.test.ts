import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { clearCoinCatalog, coinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { LISTED_COIN_ROWS } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { createListedCoins } from "./listed-coins.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("MISSION_CONTROL_TEST_DATABASE_URL is not set");
const admin = new Pool({ connectionString: databaseUrl });
const replica = new Pool({ connectionString: urlAs(databaseUrl, "blast_replica") });

before(() => seedChainRead(admin, { listed_coins: LISTED_COIN_ROWS.toReversed() }));
after(() => Promise.all([admin.end(), replica.end()]));

test("the view's own rows, numbers and pools included, are the list a reader's login gets", async () => {
  clearCoinCatalog();
  await createListedCoins({ database: () => autocommitReader(replica, "social") }).refresh();
  assert.deepEqual(coinCatalog().rows, LISTED_COIN_ROWS);
});
