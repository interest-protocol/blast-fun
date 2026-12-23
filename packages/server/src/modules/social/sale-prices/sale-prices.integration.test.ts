import assert from "node:assert/strict";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { createAdminPricesRoute } from "./admin-route.ts";
import { coinNamesAt, launchFeeMistAt, postQuantumTermsAt, presaleFeeMistAt, readSalePrice } from "./prices.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const url = "https://backend.test/api/admin/prices";
const NAMES = { treasury: `0x${"7".repeat(64)}`, priceUnits: 50_000_000n, days: 365, priceVersion: "2026-12-18" };
const WORKER = { worker: `0x${"e".repeat(64)}`, fee_mist: "2500000000" };
const post = (body: unknown) => new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

type Listed = { products: { product: string; amount: number | null; hours: number | null; on_sale: boolean; history: { from: number | null; to: number; reason: string }[] }[] };

test("the admin website sets a price for the next buyers, and every change keeps its reason", { skip }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "sale-prices-test");
  try {
    const route = createAdminPricesRoute(() => web, () => ({ coinNames: NAMES, coinNamesRead: true, promotions: null, promotedSpotsRead: false,
      launchPostQuantum: { terms: WORKER }, social: { presaleFeeTreasury: NAMES.treasury, launchFeeTreasury: NAMES.treasury } }));
    const list = async () => await (await route(new Request(url))).json() as Listed;
    const reader = autocommitReader(web, "launchpad-sale-prices", { label: "sale-prices-test" });
    const selling = async () => coinNamesAt(NAMES, await readSalePrice(reader, "coin_name"));

    assert.deepEqual((await list()).products, [
      { product: "coin_name", amount: 50, hours: 8_760, on_sale: true, history: [] },
      { product: "boost", amount: null, hours: null, on_sale: false, history: [] },
      { product: "presale", amount: 10, hours: null, on_sale: true, history: [] },
      { product: "coin_launch", amount: 0, hours: null, on_sale: true, history: [] },
      { product: "post_quantum", amount: 2.5, hours: null, on_sale: true, history: [] },
    ]);
    assert.deepEqual(await selling(), NAMES);

    const change = async (body: unknown) => await (await route(post(body))).json() as { changed?: boolean };
    assert.equal((await change({ product: "coin_name", amount: 75, reason: "Jose: raise" })).changed, true);
    const first = await selling();
    assert.deepEqual([first.priceUnits, first.priceVersion], [75_000_000n, "admin-1"]);
    assert.equal((await change({ product: "coin_name", amount: 75, reason: "again" })).changed, false, "the same price keeps its version");
    await change({ product: "coin_name", amount: 60, reason: "Jose: sale" });
    assert.equal((await selling()).priceVersion, "admin-2");
    // A price never opens a sale: a boost has one now and is still closed.
    await change({ product: "boost", amount: 25, reason: "Jose: first price" });

    const presaleFee = async () => presaleFeeMistAt(await readSalePrice(reader, "presale"));
    assert.equal(await presaleFee(), 10_000_000_000n);
    assert.equal((await change({ product: "presale", amount: 1, reason: "Jose: testing" })).changed, true);
    assert.equal(await presaleFee(), 1_000_000_000n);

    const launchFee = async () => launchFeeMistAt(await readSalePrice(reader, "coin_launch"));
    assert.equal(await launchFee(), 0n);
    await change({ product: "coin_launch", amount: 2, reason: "Jose: first price" });
    assert.equal(await launchFee(), 2_000_000_000n);
    await change({ product: "coin_launch", amount: 0, reason: "Jose: free again" });
    assert.equal(await launchFee(), 0n);
    const quantum = async () => postQuantumTermsAt(WORKER, await readSalePrice(reader, "post_quantum"));
    assert.deepEqual(await quantum(), WORKER, "the settings' price until the admin website sets one");
    await change({ product: "post_quantum", amount: 1, reason: "Jose: testing" });
    assert.deepEqual(await quantum(), { worker: WORKER.worker, fee_mist: "1000000000" });

    const [names, boost, presale, launch, postQuantum] = (await list()).products;
    assert.deepEqual(names?.history.map(({ from, to, reason }) => [from, to, reason]), [[75, 60, "Jose: sale"], [50, 75, "Jose: raise"]]);
    assert.deepEqual([boost?.amount, boost?.on_sale, boost?.history[0]?.from], [25, false, null]);
    assert.deepEqual([presale?.amount, presale?.on_sale, presale?.history[0]?.from], [1, true, 10]);
    assert.deepEqual([launch?.amount, launch?.history.map(({ from, to }) => [from, to])], [0, [[2, 0], [0, 2]]]);
    assert.deepEqual([postQuantum?.amount, postQuantum?.history[0]?.from], [1, 2.5]);
  } finally {
    await web.end();
    await database.drop();
  }
});
