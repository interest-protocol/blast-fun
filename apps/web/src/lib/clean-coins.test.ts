import assert from "node:assert/strict";
import test from "node:test";

import { QueryClient } from "@tanstack/react-query";
import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";

import { appHomeQuery, filteredLaunchesQuery } from "#web/components/social/app-home/app-home-client.ts";
import { Board } from "../../e2e/stub/home-read.ts";
import { listedCoins } from "./clean-coins.ts";

const coin = (symbol: string, over: object = {}) => ({ symbol, name: `The ${symbol} coin`, quote: { type: CREATE_SUI_QUOTE_TYPE }, ...over });
const paid = (symbol: string) => coin(symbol, { promoted_until_ms: 1 });
const page = (...coins: object[]) => ({ coins, total: 40 }) as unknown as HomeCoinsPage;
const symbols = (rows: readonly Readonly<{ symbol: string }>[]) => rows.map(({ symbol }) => symbol);

test("a Trending page leaves out slurs and test coins and counts them off the total", () => {
  const listed = listedCoins(page(coin("A"), coin("FAGS"), coin("B", { name: "Mysten Fags" }), coin("T", { quote: { type: CREATE_TEST_SUI_QUOTE_TYPE } }), coin("C")));
  assert.deepEqual([symbols(listed.coins), listed.total], [["A", "C"], 37]);
  const clean = page(coin("A"), coin("C"));
  assert.equal(listedCoins(clean), clean, "nothing to leave out, the same page");
});

test("Trending's first place stays earned when its coin drops out, and the paid coins keep the places under it", () => {
  assert.deepEqual(symbols(listedCoins(page(coin("FAGS"), paid("P1"), paid("P2"), coin("A"), coin("B"))).coins), ["A", "P1", "P2", "B"]);
  assert.deepEqual(symbols(listedCoins(page(coin("A"), paid("P1"), coin("FAGS"), coin("B"))).coins), ["A", "P1", "B"]);
  assert.deepEqual(symbols(listedCoins(page(paid("P1"), coin("FAGS"), coin("B"))).coins), ["P1", "B"], "a paid coin that earned first keeps it");
});

test("Launches reads every column, filtered or not, and its paid coins without slurs", async (t) => {
  const board = new Board();
  const kept = board.read("24h").columns;
  for (const lane of ["new", "graduating", "graduated"] as const) board.boosts.set(board.add(lane, "FAGS", "Mysten Fags").n, Date.now() + 60_000);
  board.boosts.set(board.lanes.new[1]!, Date.now() + 60_000);
  t.mock.method(globalThis, "fetch", async () => Response.json(board.read("24h")));
  const client = new QueryClient();
  t.after(() => client.clear());
  for (const read of [() => client.fetchQuery(appHomeQuery("24h")), () => client.fetchQuery(filteredLaunchesQuery("/api/app/home?window=24h"))]) {
    const { columns, promoted } = await read();
    // The stub's lanes hold a fixed number of rows, so the added coin pushed out each lane's last one.
    for (const lane of ["new", "graduating", "graduated"] as const) assert.deepEqual(symbols(columns[lane]), symbols(kept[lane]!).slice(0, -1), lane);
    assert.deepEqual(symbols(promoted!), [symbols(kept.new!)[0]]);
  }
});
