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
const NAMES = { treasury: `0x${"7".repeat(64)}`, days: 365 };
const WORKER = { worker: `0x${"e".repeat(64)}`, fee_mist: "2500000000" };
const post = (body: unknown) => new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

type Listed = { products: { product: string; amount: number | null; currency: string; hours: number | null; on_sale: boolean; history: { from: number | null; to: number; currency: string; reason: string }[] }[] };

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
      { product: "coin_name", amount: null, currency: "SUI", hours: 8_760, on_sale: false, history: [] },
      { product: "boost", amount: null, currency: "SUI", hours: null, on_sale: false, history: [] },
      { product: "presale", amount: 10, currency: "SUI", hours: null, on_sale: true, history: [] },
      { product: "coin_launch", amount: 0, currency: "SUI", hours: null, on_sale: true, history: [] },
      { product: "post_quantum", amount: 2.5, currency: "SUI", hours: null, on_sale: true, history: [] },
    ]);
    assert.equal(await selling(), null, "a name is not sold before its first price");
    // As a server from before names cost SUI writes it, and as it is in production.
    await web.query("INSERT INTO mission_control_sale_price (product, amount) VALUES ('coin_name', 75), ('boost', 1)");
    assert.equal(await selling(), null, "75 USDC is not a price in SUI");
    assert.equal((await list()).products[0]?.amount, null);
    assert.equal((await readSalePrice(reader, "boost"))?.amount, 1, "a boost's price was always in SUI");

    const change = async (body: unknown) => await (await route(post(body))).json() as { changed?: boolean };
    assert.equal((await route(post({ product: "coin_name", amount: 75, reason: "a page that still says USDC" }))).status, 409);
    assert.equal(await selling(), null);
    assert.equal((await change({ product: "coin_name", amount: 75, currency: "SUI", reason: "Jose: raise" })).changed, true, "the same number, now in SUI");
    const first = await selling();
    assert.deepEqual([first?.priceMist, first?.priceVersion], [75_000_000_000n, "admin-2"]);
    assert.equal((await change({ product: "coin_name", amount: 75, currency: "SUI", reason: "again" })).changed, false, "the same price keeps its version");
    await change({ product: "coin_name", amount: 60, currency: "SUI", reason: "Jose: sale" });
    assert.equal((await selling())?.priceVersion, "admin-3");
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

    // Changes logged before 2026-12-23 name no coin: a coin name was in USDC then, a boost in SUI.
    for (const target of ["coin_name", "boost"]) {
      await web.query(
        `INSERT INTO social_operator_log (operator_id, action, target, before, after, reason, acted_at)
         VALUES ('admin-console', 'price.set', $1, NULL, '{"amount":1}', 'Jose: first test', now() - interval '1 day')`,
        [target],
      );
    }
    const [names, boost, presale, launch, postQuantum] = (await list()).products;
    assert.deepEqual([names?.amount, names?.on_sale], [60, true]);
    assert.deepEqual(names?.history.map(({ from, to, currency, reason }) => [from, to, currency, reason]),
      [[75, 60, "SUI", "Jose: sale"], [null, 75, "SUI", "Jose: raise"], [null, 1, "USDC", "Jose: first test"]]);
    assert.deepEqual([boost?.amount, boost?.on_sale, boost?.history.map(({ from, to, currency }) => [from, to, currency])],
      [25, false, [[1, 25, "SUI"], [null, 1, "SUI"]]]);
    assert.deepEqual([presale?.amount, presale?.on_sale, presale?.history[0]?.from], [1, true, 10]);
    assert.deepEqual([launch?.amount, launch?.history.map(({ from, to }) => [from, to])], [0, [[2, 0], [0, 2]]]);
    assert.deepEqual([postQuantum?.amount, postQuantum?.history[0]?.from], [1, 2.5]);
  } finally {
    await web.end();
    await database.drop();
  }
});
