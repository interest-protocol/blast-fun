import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { listedCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { followingKeys, presaleIdsOf } from "./app-home-following.ts";
import { statKey, type LiveStat } from "./app-home-live.ts";
import { launchMembers, launchReadIds } from "./LaunchFilters.tsx";
import { coinsPastLanes, lastTradeOf, withCoinsPastLanes } from "./personal-lanes.ts";

const NOW = 1_800_000_000_000;
const NO_LANES = { new: [], graduating: [], graduated: [] };
const type = (n: number) => `0x${n}::coin::COIN`;
const row = (coinType: string, over: Partial<AppHomeCoin>) => ({
  coin_type: coinType, launch_id: null, presale_id: null, curve: null, sale: null, lifecycle: "migrated", progress_bps: null, launched_ms: NOW - 60_000,
  market_cap_usd: "900.00", volume_usd: "0.00", holders: 3, last_trade_ms: null, price_as_of_ms: NOW - 9_000, activity: { latest_ms: null, claimers: 0, backers: 0, preview: [] }, ...over,
}) as unknown as AppHomeCoin;
const curve = (n: number, bps: number | null, over: Partial<AppHomeCoin> = {}) =>
  row(type(n), { launch_id: "0xa", curve: { lifecycle: "live" } as AppHomeCoin["curve"], progress_bps: bps, ...over });
const graduated = (n: number, volume: string) =>
  row(type(n), { launch_id: "0xb", curve: { lifecycle: "migrated" } as AppHomeCoin["curve"], volume_usd: volume });
const names = (rows: readonly AppHomeCoin[] | null | undefined) => rows?.map((coin) => coin.coin_type);
const lanesOf = (lanes: Parameters<typeof coinsPastLanes>[0], own: readonly AppHomeCoin[], over: Partial<Parameters<typeof withCoinsPastLanes>[2]> = {}) => {
  const past = coinsPastLanes(lanes, own, new Set(own.map((coin) => statKey(coin.coin_type))));
  const joined = withCoinsPastLanes(lanes, past, { filters: {}, stats: new Map(), nowMs: NOW, ...over });
  return [names(joined.new), names(joined.graduating), names(joined.graduated)];
};

test("a held coin past a lane's first twenty joins its lane, below them and fullest first; one already there never doubles", () => {
  const lanes = { new: [curve(1, 4_000)], graduating: [curve(2, 9_000)], graduated: [] };
  const own = [curve(3, 100), curve(4, 300), curve(1, 4_000), curve(2, 4_900), curve(5, 5_000)];
  assert.deepEqual(lanesOf(lanes, own), [[type(1), type(4), type(3)], [type(2), type(5)], []]);
  assert.deepEqual(lanesOf({ ...lanes, new: null }, own)[0], undefined, "a lane still loading stays so");
});

test("launches and listed meme coins join: another listed token and a curve with no known target stay out", () => {
  const typeOf = (symbol: string) => listedCoins().find((coin) => coin.symbol === symbol)!.coinType;
  const own = [row(typeOf("SUI"), {}), row(typeOf("BROOK"), {}), row(typeOf("OLDIE"), { volume_usd: "5.00" }), row(typeOf("BELL"), { volume_usd: "4.00" }), graduated(6, "9.00"), curve(8, null)];
  assert.deepEqual(lanesOf(NO_LANES, own), [[], [], [type(6), typeOf("OLDIE"), typeOf("BELL")]]);
});

test("Positions still shows a coin the public lanes leave out for its name", () => {
  assert.deepEqual(lanesOf(NO_LANES, [{ ...graduated(6, "9.00"), name: "Mysten Fags", symbol: "FAGS" }]), [[], [], [type(6)]]);
});

test("a kept row whose coin the wallet has sold is gone at once", () => {
  assert.deepEqual(names(coinsPastLanes(NO_LANES, [curve(1, 100), curve(2, 100)], new Set([statKey(type(2))]))), [type(2)]);
  assert.deepEqual(coinsPastLanes(NO_LANES, [curve(1, 100)], null), []);
});

test("a joining coin stands where its streamed progress puts it, and passes that lane's filter", () => {
  const stat = (progressBps: number, lifecycle = "live") => ({ checkpoint: 1, atMs: NOW, lifecycle, progressBps }) as unknown as LiveStat;
  const stats = new Map([[statKey(type(1)), stat(5_100)], [statKey(type(2)), stat(10_000, "migrated")]]);
  const own = [curve(1, 4_900), curve(2, 9_900), curve(3, 100, { holders: 24 }), curve(4, 100, { holders: 25 })];
  assert.deepEqual(lanesOf(NO_LANES, own, { stats, filters: { new: { min_holders: 25 }, graduating: { progress_bps: 5_100 } } }), [[type(4)], [type(1)], [type(2)]]);
  assert.deepEqual(lanesOf(NO_LANES, own, { stats, filters: { graduating: { progress_bps: 5_200 } } })[1], []);
});

test("Last trade counts trades only, at their own time: a claim is none, and pool volume proves its window's start", () => {
  const minute = 60_000;
  const at = (n: number, over: object, activity: object = {}) =>
    ({ ...graduated(n, "1.00"), activity: { latest_ms: null, claimers: 0, backers: 0, preview: [], ...activity }, ...over }) as unknown as AppHomeCoin;
  const traded = at(1, {}, { latest_ms: NOW - 80_000 });
  const claimed = at(2, {}, { latest_ms: NOW, claimers: 1, preview: [{ buys: { latest_ms: NOW - 50 * minute }, sells: null }] });
  const swapped = at(3, { volume_5m: { usd: "0.50", as_of_ms: NOW - minute } });
  const quiet = at(4, { volume_5m: { usd: "0.00", as_of_ms: NOW } });
  const stat = { tradedSinceMs: NOW - 30_000 } as unknown as LiveStat;
  assert.deepEqual([traded, claimed, swapped, quiet].map((coin) => lastTradeOf(coin, undefined)), [NOW - 80_000, NOW - 50 * minute, NOW - 6 * minute, null]);
  assert.equal(lastTradeOf(quiet, stat), NOW - 30_000);
  const within = (trade_seconds: number) => lanesOf(NO_LANES, [traded, claimed, swapped, quiet], { filters: { graduated: { trade_seconds } } })[2];
  assert.deepEqual([within(60), within(300), within(3_600)], [[], [type(1)], [type(1), type(2), type(3)]]);
});

test("the coins to read are those every switch keeps, and none before each has settled", () => {
  const [a, b, c] = [1, 2, 3].map((n) => statKey(type(n)));
  const held = new Set([a!, b!]);
  assert.deepEqual([...launchMembers(held, new Set([b!, c!]))!], [b]);
  assert.equal(launchMembers(held, undefined), held);
  assert.deepEqual([launchMembers(undefined, undefined), launchMembers("pending", undefined), launchMembers("unavailable", held), launchMembers(held, null)], [null, null, null, null]);
});

test("a presale you follow by its id joins its lane, is read by that id, and counts as held when you hold its coin", () => {
  const presale = `0x${"7".repeat(64)}`;
  const followed = followingKeys([], new Set([presale, type(1)]));
  const listed = row(type(2), { presale_id: presale, launch_id: null });
  assert.deepEqual(names(coinsPastLanes(NO_LANES, [listed, curve(1, 100), curve(3, 100)], followed)), [type(2), type(1)]);
  assert.deepEqual(launchReadIds(followed, []), [statKey(type(1)), presale].toSorted());
  const held = new Set([statKey(type(2)), statKey(type(3))]);
  assert.deepEqual([...launchMembers(held, followed, new Map([[statKey(type(2)), presale]]))!], [statKey(type(2))]);
});

test("a presale's coin is read by its presale, and a type the read refuses never joins a batch", () => {
  const presale = `0x${"7".repeat(64)}`;
  const [plain, sold] = [statKey(type(1)), statKey(type(2))];
  const pool = statKey(`0x9::lp::LP<${type(1)}, 0x2::sui::SUI>`);
  const presales = presaleIdsOf([{ coin_type: type(2), presale_id: presale }, { coin_type: type(1), presale_id: null }]);
  assert.deepEqual(launchReadIds(new Set([plain, sold, pool]), [undefined, presales]), [plain, presale].toSorted());
  assert.deepEqual(launchReadIds(null, [presales]), []);
});
