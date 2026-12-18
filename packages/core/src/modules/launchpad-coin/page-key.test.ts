import assert from "node:assert/strict";
import test from "node:test";

import { normalizeStructTag } from "@mysten/sui/utils";
import { parseCoinPageKey, shortCoinPagePath } from "./page-key.ts";

test("coin pages accept Move identifiers with leading underscores in nested types", () => {
  const type = "0x2::_pool::_Pool<vector<0x42::_coin::_Coin>>";
  assert.deepEqual(parseCoinPageKey(type), { kind: "coin-type", coinType: normalizeStructTag(type) });
  assert.equal(parseCoinPageKey("0x2::_pool::_Pool<0x42::9coin::_Coin>"), null);
});

test("short coin links round-trip a launch ID in 44 characters or fewer", () => {
  for (const launchId of [
    `0x${"ab".repeat(32)}`,
    `0x${"00".repeat(31)}01`,
    `0x${"ff".repeat(32)}`,
    "0x0dc2f4c9b8a1e2d3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7",
  ]) {
    const path = shortCoinPagePath(launchId)!;
    const key = path.slice("/coin/".length);
    assert.ok(key.length <= 44, path);
    assert.deepEqual(parseCoinPageKey(key), { kind: "launch-id", launchId });
  }
});

test("short coin links have one spelling and never shadow other keys", () => {
  const key = shortCoinPagePath(`0x${"ab".repeat(32)}`)!.slice("/coin/".length);
  assert.equal(parseCoinPageKey(`1${key}`), null);
  assert.equal(parseCoinPageKey(`${key.slice(0, -1)}0`), null);
  assert.equal(shortCoinPagePath("0xAB"), null);
});
