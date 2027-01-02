import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";

import { fixturePresale, FIXTURE_NOW } from "../../../../../test/fixtures/social/feed-fixtures.ts";
import { boardCoinKey, boardCoins, saleFill, withReadCoins } from "./posts-model.ts";

const MIN = 60_000;
const id = (digit: string) => `0x${digit.repeat(64)}`;
const row = (digit: string, coin = digit) => ({ presale_id: id(digit), coin_type: `0x${coin}::c::C` }) as unknown as AppHomeCoin;

test("a sale's bar stands only while it raises, and is never full before it is", () => {
  const bar = (patch: Parameters<typeof fixturePresale>[0], nowMs = FIXTURE_NOW) => saleFill(fixturePresale({ raised: "50", raise_target: "200", ...patch }), nowMs);
  const over = { end_ms: FIXTURE_NOW - MIN };
  assert.deepEqual([bar({}), bar({ raised: "300" }), bar({ lifecycle: "funded", ...over }), bar({ raised: "200", ...over })], [25, 100, 25, 100]);
  assert.equal(bar({ raised: "9999999999999999", raise_target: "10000000000000000" }), 99);
  assert.equal(bar({ ...over, raised: "9999999999999999", raise_target: "10000000000000000" }), null, "one atom short of its target is not funded");
  assert.deepEqual([bar(over), bar({ start_ms: FIXTURE_NOW + MIN }), bar({ lifecycle: "pending" }), bar({ lifecycle: "cancelled" }), bar({ lifecycle: "migrated" })], [null, null, null, null, null]);
});

test("a coin read by its id stands beside the board's, under its own sale, and the board's own row stands", () => {
  const launch = { presale_id: null, coin_type: "0xf::c::C" } as unknown as AppHomeCoin;
  const board = boardCoins({ new: [], graduating: [], graduated: [row("a"), launch] });
  assert.equal(withReadCoins(board, []), board, "nothing read, nothing new to draw");
  // A second sale of one coin trades as itself, not through the first; a launch's coin, which names no sale, answers for its type.
  const read = { ...row("e", "a"), launch_id: null, curve: null, lifecycle: "migrated", sale: null, graduated_ms: 1, activity: { claimers: 0, latest_ms: 1 } } as unknown as HomeCoin;
  const coins = withReadCoins(board, [read, { ...read, ...row("a"), symbol: "OTHER" } as HomeCoin]);
  assert.equal(coins.get(boardCoinKey(read))?.row.presale_id, id("e"));
  assert.equal(coins.get(id("a")), board.get(id("a")));
  assert.equal(coins.get(boardCoinKey(launch))?.row, launch);
});
