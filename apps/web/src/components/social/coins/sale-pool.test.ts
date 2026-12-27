import assert from "node:assert/strict";
import test from "node:test";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

import { heldSalePool, salePoolOf, saleWatch } from "./sale-pool.ts";

const TYPE = `0x${"0".repeat(62)}c9::moon::MOON`;
const POOL = `bluefin:0x${"d".repeat(64)}`;
const row = {
  presale_id: `0x${"a".repeat(64)}`, coin_type: TYPE, symbol: "MOON", decimals: 9, lifecycle: "migrated", launched_ms: 1_000, pool_key: POOL,
  quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, live_inputs: { circulating_supply: "5" },
} as unknown as HomeCoin;

test("a graduated sale's row names its pool, itself or with its liquidity; any other row names none", () => {
  assert.equal(salePoolOf(row)?.poolKey, POOL);
  assert.equal(salePoolOf({ ...row, pool_key: undefined, pool_liquidity: { chain: "sui", pool_key: POOL, usd: "1", reserves_as_of_ms: 1 } })?.poolKey, POOL);
  assert.equal(salePoolOf({ ...row, pool_key: `blast_curve:0x${"d".repeat(64)}` }), null);
  assert.equal(salePoolOf({ ...row, lifecycle: "live" }), null, "a sale still raising");
  assert.equal(salePoolOf({ ...row, presale_id: null }), null, "a curve coin");
  assert.equal(salePoolOf({ ...row, launched_ms: null }), null);
  assert.equal(salePoolOf(undefined), null);
});

test("the pool comes from whichever public read the tab holds, the newest one first", () => {
  const client = createTestQueryClient();
  assert.equal(heldSalePool(client, TYPE), null);
  client.setQueryData(queryKeys.appHome("24h"), { as_of: { timestamp_ms: 10 }, columns: { new: [], graduating: [], graduated: [row] } });
  assert.equal(heldSalePool(client, "0xc9::moon::MOON")?.supply, "5", "a short address is the same coin");
  client.setQueryData(queryKeys.home.discover("a"), { as_of: { timestamp_ms: 20 }, coins: [{ ...row, live_inputs: { circulating_supply: "7" } }] });
  client.setQueryData(queryKeys.home.coins("24h", ["b"]), { as_of: { timestamp_ms: 30 }, coins: [{ ...row, pool_key: undefined, live_inputs: { circulating_supply: "8" } }] });
  assert.deepEqual([heldSalePool(client, TYPE)?.poolKey, heldSalePool(client, TYPE)?.supply], [POOL, "8"], "a newer row that names no pool still names the supply");
  // One answer can hold rows of different ages: each row's own time counts.
  client.setQueryData(queryKeys.home.coins("24h", ["c"]), { as_of: { timestamp_ms: 40 }, row_clocks: { [row.presale_id!]: { as_of: { timestamp_ms: 5 }, clock_ms: 5 } }, coins: [{ ...row, live_inputs: { circulating_supply: "4" } }] });
  assert.equal(heldSalePool(client, TYPE)?.supply, "8");
  for (const [id, checkpoint, supply] of [["d", 2, "11"], ["e", 3, "12"], ["f", 1, "13"]] as const) client.setQueryData(queryKeys.home.coins("24h", [id]), { as_of: { timestamp_ms: 50, checkpoint }, coins: [{ ...row, live_inputs: { circulating_supply: supply } }] });
  assert.equal(heldSalePool(client, TYPE)?.supply, "12", "of one moment, the higher checkpoint is newer");
  assert.equal(heldSalePool(client, `0x${"0".repeat(62)}ca::moon::MOON`), null);
  client.clear();
});

test("a watched sale is found in a list the server sent with the page, follows a list put in another's place, and stays the same object otherwise", () => {
  const client = createTestQueryClient();
  const list = (supply: string, at: number) => ({ as_of: { timestamp_ms: at, checkpoint: at }, coins: [{ ...row, live_inputs: { circulating_supply: supply } }] });
  const seeded = client.getQueryCache().build(client, { queryKey: queryKeys.home.coins("24h", ["a"]), initialData: list("5", 10) });
  assert.equal(seeded.state.dataUpdateCount, 0);
  const watch = saleWatch(TYPE);
  const first = watch(client);
  assert.equal(first?.supply, "5");
  assert.equal(watch(client), first);
  client.setQueryData(queryKeys.home.coins("24h", ["b"]), { as_of: { timestamp_ms: 20, checkpoint: 20 }, coins: [] });
  client.setQueryData(queryKeys.home.discover("c"), list("5", 30));
  assert.equal(watch(client), first, "nothing about this sale changed");
  client.removeQueries({ queryKey: queryKeys.home.discover("c") });
  client.setQueryData(queryKeys.home.discover("c"), list("6", 40));
  assert.equal(watch(client)?.supply, "6", "one answer put in the place of another");
  client.clear();
  assert.equal(watch(client), null);
});
