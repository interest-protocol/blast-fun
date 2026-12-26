import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

import { homeCoinKey } from "../coin-home/home-model.ts";
import { statKey, type LiveStat } from "./app-home-live.ts";
import { markedCoins, paidCoins, seatPaidCoins } from "./paid-places.ts";
import { quietLanes } from "./quiet-lanes.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const type = (name: string) => `0x1::${name}::COIN`;
const coin = (name: string, bps: number, { launched = 500, traded = 400, sale = null }: { launched?: number; traded?: number; sale?: object | null } = {}) => ({
  coin_type: type(name), launch_id: sale ? null : name, presale_id: sale ? name : null, sale, lifecycle: sale ? "open" : "live", curve: sale ? null : { lifecycle: "live" },
  progress_bps: bps, launched_ms: NOW - launched * HOUR, last_trade_ms: NOW - traded * HOUR, price_as_of_ms: null,
  activity: { claimers: 0, backers: 0, latest_ms: null, preview: [] },
}) as unknown as AppHomeCoin;
const names = (rows: readonly AppHomeCoin[] | null) => rows?.map(({ coin_type }) => coin_type.split("::")[1]).join(" ");
const every = () => true;
const NONE: ReadonlySet<string> = new Set();

const NEW = [coin("sale", 0, { sale: {} }), coin("full", 4_500, { traded: 0 }), coin("old", 3_100), coin("older", 2_100), coin("oldest", 1_500),
  coin("quiet", 1_400), coin("busy", 1_200, { traded: 4 }), coin("born", 800, { launched: 2, traded: 2 }), coin("dust", 100), coin("last", 50)];
const LANES = { new: NEW, graduating: [coin("ready", 7_400)], graduated: [] };

test("a quiet day: Bonding fills to five with the fullest of New, and New starts with its presales and what moves today", () => {
  const lanes = quietLanes(LANES, new Map(), NOW, every, NONE);
  assert.equal(names(lanes.graduating), "ready full old older oldest");
  assert.equal(names(lanes.new), "sale busy born quiet dust last");
});

test("a live trade brings a quiet coin up, and live progress decides which coin is closest", () => {
  const stats = new Map([
    [statKey(type("dust")), { checkpoint: 1, atMs: NOW, tradedSinceMs: NOW - HOUR } as unknown as LiveStat],
    [statKey(type("quiet")), { checkpoint: 1, atMs: NOW, progressBps: 4_900, lifecycle: "live" } as unknown as LiveStat],
  ]);
  const lanes = quietLanes(LANES, stats, NOW, every, NONE);
  assert.equal(names(lanes.graduating), "ready quiet full old older");
  assert.equal(names(lanes.new), "sale busy born dust oldest last");
});

test("a busy day, a filtered lane and a loading lane change nothing, and New keeps five coins", () => {
  const busy = { new: [coin("a", 900, { traded: 1 }), coin("b", 800, { traded: 9 })], graduating: ["c", "d", "e", "f", "g"].map((name) => coin(name, 6_000)), graduated: [] };
  assert.deepEqual(quietLanes(busy, new Map(), NOW, every, NONE), busy);
  assert.equal(quietLanes(LANES, new Map(), NOW, (column: AppHomeColumn) => column !== "new", NONE), LANES);
  assert.equal(names(quietLanes(LANES, new Map(), NOW, (column) => column !== "graduating", NONE).graduating), "ready");
  assert.equal(quietLanes({ ...LANES, graduating: null }, new Map(), NOW, every, NONE).graduating, null);
  const small = quietLanes({ ...LANES, new: NEW.slice(1, 7), graduating: [] }, new Map(), NOW, every, NONE);
  assert.deepEqual([names(small.new), names(small.graduating)], ["busy old older oldest quiet", "full"]);
});

test("a boosted coin keeps its column, its place and its mark on a quiet day", () => {
  const seat = (...boosted: readonly AppHomeCoin[]) => {
    const { lanes, seated } = seatPaidCoins(quietLanes(LANES, new Map(), NOW, every, new Set(boosted.map(homeCoinKey))), paidCoins(boosted, new Map(), NOW), every);
    return [names(lanes.new), names(lanes.graduating), names([...LANES.new, ...LANES.graduating, coin("late", 6_000)].filter((row) => markedCoins(seated, lanes).includes(homeCoinKey(row))))];
  };
  // Boosted, the fullest of New: it stays in New, second, as on a busy day.
  assert.deepEqual(seat(NEW[1]!), ["sale full busy born dust last", "ready old older oldest quiet", "full"]);
  // Boosted, and it does not move today.
  assert.deepEqual(seat(NEW[8]!), ["sale dust busy born quiet last", "ready full old older oldest", "dust"]);
  // With no presale above it, being paid still does not buy the first place, and the coin that earned it by itself keeps it.
  const lead = (name: string) => names(seatPaidCoins(quietLanes({ ...LANES, new: NEW.slice(1) }, new Map(), NOW, every, new Set([name])), paidCoins(NEW.filter((row) => homeCoinKey(row) === name), new Map(), NOW), every).lanes.new);
  assert.equal(lead(homeCoinKey(NEW[1]!)), "busy full born dust last");
  assert.equal(lead(homeCoinKey(NEW[6]!)), "busy born quiet dust last");
  // Boosted in Bonding, and left out by the read: right under the first.
  assert.deepEqual(seat(coin("late", 6_000)), ["sale busy born quiet dust last", "ready late full old older oldest", "late"]);
  // The coin that earned Bonding's first place keeps it, unmarked.
  assert.deepEqual(seat(LANES.graduating[0]!), ["sale busy born quiet dust last", "ready full old older oldest", ""]);
});
