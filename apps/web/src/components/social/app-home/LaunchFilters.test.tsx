import assert from "node:assert/strict";
import test from "node:test";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { launchFilterUrl } from "./app-home-model.ts";
import { filterLaunches, launchEmptyReason, launchMembership } from "./LaunchFilters.tsx";
import { statKey } from "./app-home-live.ts";
import { largeBuyAccent } from "./use-home-board.ts";

const coin = (n: number) => ({ coin_type: "0x" + n + "::coin::COIN", symbol: "SAME" }) as AppHomeCoin;
const a = coin(1), b = coin(2), c = coin(3);
const board = { new: [b, a, c], graduating: [a], graduated: null };
const held = new Set([a, b].map(row => statKey(row.coin_type)));
const following = new Set([a, c].map(row => statKey(row.coin_type)));

test("launch filters intersect by canonical type, retaining lane order and unavailable lanes", () => {
  assert.equal(filterLaunches(board), board);
  assert.deepEqual(filterLaunches(board, held).new, [b, a]);
  assert.deepEqual(filterLaunches(board, undefined, following).new, [a, c]);
  assert.deepEqual(filterLaunches(board, held, following), { new: [a], graduating: [a], graduated: null });
});

test("Following keeps a presale's row by the presale id it was followed under", () => {
  const sale = { ...coin(4), presale_id: "0xsale" } as AppHomeCoin;
  assert.deepEqual(filterLaunches({ ...board, new: [a, sale, c] }, undefined, new Set(["0xsale"])).new, [sale]);
});

test("pending, empty and unavailable filters cannot leak the unfiltered board", () => {
  for (const state of ["pending", "unavailable", new Set<string>()] as const) {
    assert.deepEqual(filterLaunches(board, state).new, []);
  }
  assert.deepEqual(filterLaunches(board, held, null).new, []);
});

test("the strongest accent needs a thousand-dollar buy and a fresh cooldown", () => {
  for (const usd of [null, "1", "100", "999.99", "999.99999999999999"]) assert.equal(largeBuyAccent("buy", usd, 20, 10), false);
  assert.equal(largeBuyAccent("buy", "1000", 10, 10), true);
  assert.equal(largeBuyAccent("buy", "2000", 9, 10), false);
  assert.equal(largeBuyAccent("sell", "2000", 11, 10), false);
});

test("filter links carry only switches and clearing restores the other query and fragment", () => {
  const home = "https://dev.blast.fun/?theme=dark#new";
  const both = launchFilterUrl(home, true, true);
  assert.equal(both.search, "?theme=dark&positions=1&followBuys=1");
  assert.equal(launchFilterUrl(both.href, false, false).href, home);
});

test("only settled, complete personal results explain an empty board", () => {
  assert.equal(launchEmptyReason(undefined, null, 0, null), null);
  assert.equal(launchEmptyReason(undefined, new Set(), 0, null), "none");
  assert.equal(launchEmptyReason(undefined, new Set(), 3, null), "quiet");
  assert.equal(launchEmptyReason(undefined, new Set(), 3, 500), null);
  assert.equal(launchEmptyReason(held, following, 3, null), null);
  assert.equal(launchEmptyReason(new Set(), undefined, undefined, null), "wallet");
  assert.equal(launchEmptyReason("pending", undefined, undefined, null), null);
});

test("Positions keeps only the current wallet's visible membership through a refresh", () => {
  const snapshot = launchMembership(null, "owner", held);
  assert.ok(snapshot);
  const refreshing = launchMembership(snapshot, "owner", "pending");
  assert.equal(refreshing, snapshot);
  assert.deepEqual(filterLaunches(board, refreshing.keys, following).new, [a]);
  assert.equal(launchMembership(snapshot, "owner", new Set(held)), snapshot);
  assert.equal(launchMembership(snapshot, "owner", following)?.keys, following);
  assert.equal(launchMembership(snapshot, "owner", new Set())?.keys.size, 0);
  assert.equal(launchMembership(snapshot, "other", "pending"), null);
  assert.equal(launchMembership(snapshot, null, "pending"), null);
  assert.equal(launchMembership(snapshot, "owner", "unavailable"), null);
  assert.equal(launchMembership(snapshot, "owner", undefined), null);
  assert.equal(launchMembership(null, "owner", "pending"), null);
});
