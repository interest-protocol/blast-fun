import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

import { statKey, type LiveStat } from "./app-home-live.ts";
import { markedCoins, paidCoins, seatPaidCoins, withPaidCoins } from "./paid-places.ts";
import { usePaidLanes, usePaidMarks } from "./use-paid-lanes.ts";

const NOW = 1_800_000_000_000;
const type = (n: number) => `0x${n}::coin::COIN`;
const idOf = (coinType: string) => Number(coinType.split("::")[0]!.slice(2));
const curve = (n: number, bps: number) =>
  ({ coin_type: type(n), launch_id: `0x${n}`, presale_id: null, sale: null, curve: { lifecycle: "live" }, lifecycle: "migrated", progress_bps: bps, activity: { claimers: 0, backers: 0, latest_ms: null, preview: [] } }) as unknown as AppHomeCoin;
const graduate = (n: number) => ({ ...curve(n, 0), curve: { lifecycle: "migrated" }, progress_bps: null }) as unknown as AppHomeCoin;
const numbers = (rows: readonly AppHomeCoin[] | null) => rows?.map(({ coin_type }) => idOf(coin_type));
const LANES = { new: [1, 2, 3, 4, 5, 6].map((n) => curve(n, 4_000 - n)), graduating: [curve(7, 9_000), curve(8, 8_000)], graduated: [graduate(9)] };
const every = () => true;

/** The coins of each column after `promoted` paid, earliest first, and the marked ones. */
function seat(promoted: readonly AppHomeCoin[], { stats = new Map(), open = every, lanes = LANES }: {
  stats?: ReadonlyMap<string, LiveStat>; open?: (column: AppHomeColumn) => boolean; lanes?: Parameters<typeof seatPaidCoins>[0];
} = {}) {
  const { lanes: shown, seated } = seatPaidCoins(lanes, paidCoins(promoted, stats, NOW), open);
  return [numbers(shown.new), numbers(shown.graduating), numbers(shown.graduated), markedCoins(seated, shown).map((key) => idOf(key))];
}

test("a paid coin takes the best place from 2 to 5 in its own column, the earliest payer first, also one the column left out", () => {
  assert.deepEqual(seat([curve(5, 3_995), curve(20, 100), curve(21, 5_500), graduate(22)]),
    [[1, 5, 20, 2, 3, 4, 6], [7, 21, 8], [9, 22], [5, 20, 21, 22]]);
});

test("first place is always earned: its coin keeps it unmarked, and an empty or loading column sells none", () => {
  assert.deepEqual(seat([curve(1, 3_999), curve(3, 3_997)]), [[1, 3, 2, 4, 5, 6], [7, 8], [9], [3]]);
  assert.deepEqual(seat([curve(20, 100), curve(21, 9_900)], { lanes: { new: [], graduating: null, graduated: [] } }), [[], undefined, [], []]);
  const held = { ...LANES, new: [curve(5, 3_995), curve(1, 3_999)] };
  assert.deepEqual(markedCoins(new Map([[type(5), "new"], [type(8), "graduating"]]), held).map(idOf), [8], "a row the mouse holds first is not marked either");
  assert.deepEqual(markedCoins(new Map([[type(5), "graduating"]]), held).map(idOf), [5], "its new column marks it while the old one still holds its row");
});

test("a paid coin moves with its newest progress, and stays with the column that already shows it", () => {
  const stat = (progressBps: number, lifecycle: string) => ({ checkpoint: 1, atMs: NOW, lifecycle, progressBps }) as unknown as LiveStat;
  const stats = new Map([[statKey(type(20)), stat(6_000, "live")], [statKey(type(21)), stat(10_000, "migrated")], [statKey(type(8)), stat(100, "live")]]);
  assert.deepEqual(seat([curve(20, 100), curve(21, 9_900), curve(8, 8_000)], { stats }), [[1, 2, 3, 4, 5, 6], [7, 8, 20], [9, 21], [20, 8, 21]]);
});

test("a column the trader filtered keeps its own order, and brings its paid coin to no other column", () => {
  const open = (column: AppHomeColumn) => column !== "new";
  assert.deepEqual(seat([curve(5, 3_995), curve(20, 100), curve(8, 8_000)], { open }), [[1, 2, 3, 4, 5, 6], [7, 8], [9], [8]]);
  assert.equal(seatPaidCoins(LANES, paidCoins([curve(5, 3_995)], new Map(), NOW), () => false).lanes.new, LANES.new);
});

test("the stream takes each paid coin once and first, and is the same board without one", () => {
  const board = withPaidCoins(LANES, paidCoins([curve(5, 3_995), curve(20, 100), graduate(22)], new Map(), NOW));
  assert.deepEqual([numbers(board.new), numbers(board.graduated)], [[5, 20, 1, 2, 3, 4, 6], [22, 9]]);
  assert.equal(withPaidCoins(LANES, []), LANES);
});

test("no place is sold in a column the trader filtered, in Positions or in Following", () => {
  const paid = { coins: paidCoins([curve(5, 3_995), curve(8, 8_000)], new Map(), NOW), until: new Map([5, 8].map((n) => [type(n), NOW + 1])), clockMs: NOW };
  const marked = (members: ReadonlySet<string> | null, filtered: readonly AppHomeColumn[]) => {
    let keys: readonly string[] = [];
    const Lanes = () => {
      const { lanes, seated } = usePaidLanes(LANES, paid, { members }, (column) => ({ active: filtered.includes(column) }) as never, new Map(), NOW);
      keys = [...usePaidMarks(seated, lanes)];
      return null;
    };
    renderToStaticMarkup(createElement(Lanes));
    return keys.map(idOf);
  };
  assert.deepEqual([marked(null, []), marked(null, ["new"]), marked(new Set([type(5)]), [])], [[5, 8], [8], []]);
});
