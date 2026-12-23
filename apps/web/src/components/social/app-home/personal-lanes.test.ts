import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { statKey } from "./app-home-live.ts";
import { launchMembers } from "./LaunchFilters.tsx";
import { coinsPastLanes, withCoinsPastLanes } from "./personal-lanes.ts";

const NOW = 1_800_000_000_000;
const type = (n: number) => `0x${n}::coin::COIN`;
const row = (coinType: string, over: Partial<AppHomeCoin>) => ({
  coin_type: coinType, launch_id: null, presale_id: null, curve: null, sale: null, lifecycle: "migrated", progress_bps: null, launched_ms: NOW - 60_000,
  market_cap_usd: "900.00", volume_usd: "0.00", holders: 3, last_trade_ms: null, ...over,
}) as unknown as AppHomeCoin;
const curve = (n: number, bps: number, over: Partial<AppHomeCoin> = {}) =>
  row(type(n), { launch_id: "0xa", curve: { lifecycle: "live" } as AppHomeCoin["curve"], progress_bps: bps, ...over });
const names = (rows: readonly AppHomeCoin[] | null | undefined) => rows?.map((coin) => coin.coin_type);

test("a held coin past a lane's first twenty joins its lane, below them and fullest first; one already there never doubles", () => {
  const lanes = { new: [curve(1, 4_000)], graduating: [curve(2, 9_000)], graduated: [] };
  const past = coinsPastLanes(lanes, [curve(3, 100), curve(4, 300), curve(1, 4_000), curve(2, 4_900), curve(5, 5_000)], {}, NOW);
  const joined = withCoinsPastLanes(lanes, past);
  assert.deepEqual([names(joined.new), names(joined.graduating)], [[type(1), type(4), type(3)], [type(2), type(5)]]);
  assert.deepEqual(withCoinsPastLanes({ ...lanes, new: null }, past).new, null, "a lane still loading stays so");
});

test("only coins that launched here join: a listed token, a sale and a curve with no known target stay out", () => {
  const legacy = CORE_COINS.find((coin) => coin.category === "Legacy")!.coinType;
  const past = coinsPastLanes({ new: [], graduating: [], graduated: [] }, [
    row("0x2::sui::SUI", {}), row(legacy, { volume_usd: "5.00" }), row(type(6), { launch_id: "0xb", curve: { lifecycle: "migrated" } as AppHomeCoin["curve"], volume_usd: "9.00" }),
    row(type(7), { presale_id: "0x7", lifecycle: "open" }), curve(8, 0, { progress_bps: null }),
  ], {}, NOW);
  assert.deepEqual([names(past.new), names(past.graduating), names(past.graduated)], [[], [], [type(6), legacy]]);
});

test("a joining coin passes its own lane's filter first", () => {
  const own = [curve(1, 100, { holders: 24 }), curve(2, 100, { holders: 25 }), curve(3, 6_000, { holders: 1 })];
  const past = coinsPastLanes({ new: [], graduating: [], graduated: [] }, own, { new: { min_holders: 25 } }, NOW);
  assert.deepEqual([names(past.new), names(past.graduating)], [[type(2)], [type(3)]]);
});

test("the coins to read are those every switch keeps, and none before each has settled", () => {
  const [a, b, c] = [1, 2, 3].map((n) => statKey(type(n)));
  const held = new Set([a!, b!]);
  assert.deepEqual([...launchMembers(held, new Set([b!, c!]))!], [b]);
  assert.equal(launchMembers(held, undefined), held);
  assert.deepEqual([launchMembers(undefined, undefined), launchMembers("pending", undefined), launchMembers("unavailable", held), launchMembers(held, null)], [null, null, null, null]);
});
