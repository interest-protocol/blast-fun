import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EMPTY_HOME_LANE, HOME_LANE_MAX_FRAME_BYTES, applyHomeLaneFrame, encodeHomeLaneFrames, homeLaneFrameSchema, homeLaneRows,
  homeLaneLaunchId, homeLaneStatOf, mergeHomeLaneStat, type HomeLaneCoin, type HomeLaneFrame, type HomeLaneState, type HomeLaneStat,
} from "./home-lanes.ts";

const decoder = new TextDecoder();
const parse = (bytes: Uint8Array): HomeLaneFrame => {
  const text = decoder.decode(bytes);
  assert.match(text, /^event: home_lane\ndata: .+\n\n$/s);
  return homeLaneFrameSchema.parse(JSON.parse(text.slice(text.indexOf("data: ") + 6)));
};
const hex = (n: number) => n.toString(16).padStart(64, "0");
const flow = (n: number): [string, number] => [`${123_456 + n}.78`, -12_345 - n];
const stat = (n: number): HomeLaneStat => ({
  k: 250_000_000 + n, t: 1_764_000_000_000 + n, l: "live", m: `${9_876_543 + n}.12`, c: -4_321 - n, h: 12_345 + n, p: 3_999,
  w: { "5m": flow(n), "1h": flow(n + 1), "6h": flow(n + 2), "24h": flow(n + 3) },
});
/** A long coin: a 64-hex package, a long module and name, a full https icon. */
const coin = (i: number): HomeLaneCoin => ({
  i, coin: `0x${hex(i + 1)}::a_rather_long_module_name_for_a_coin::A_RATHER_LONG_COIN_STRUCT_NAME_${i}`,
  sym: `TICKER${i}`.padEnd(12, "X"), name: `A long coin name number ${i}`.padEnd(48, "."),
  icon: `https://assets.example.org/icons/${hex(i)}.webp`, v: 1, dec: 9, x: "live", venue: "blast_curve", tr: true,
  born: 1_764_000_000_000 - i, pool: `blast_curve:0x${hex(i + 100)}`, q: 0, cl: "live", s: stat(i),
});
const coins = Array.from({ length: 20 }, (_, i) => coin(i));
const order = { "5m": coins.map((each) => each.i), "1h": coins.map((each) => each.i), "6h": coins.map((each) => each.i), "24h": coins.map((each) => each.i) };

test("20 long coins with four windows fit one lane frame at about 800 bytes each", () => {
  const frames = encodeHomeLaneFrames("new", 7, { whole: true, add: coins, order });
  assert.equal(frames.length, 1);
  const bytes = frames[0]!.byteLength;
  assert.ok(bytes <= HOME_LANE_MAX_FRAME_BYTES, `${bytes} B`);
  assert.ok(bytes / coins.length <= 800, `${Math.round(bytes / coins.length)} B per coin`);
  const frame = parse(frames[0]!);
  assert.deepEqual(frame.part, [0, 1]);
  assert.equal(frame.add?.length, 20);
});

test("a lane past one frame splits into parts that rebuild it", () => {
  const many = Array.from({ length: 80 }, (_, i) => coin(i));
  const frames = encodeHomeLaneFrames("graduated", 3, { whole: true, add: many, order });
  assert.ok(frames.length > 1);
  let state: HomeLaneState | null = EMPTY_HOME_LANE;
  for (const bytes of frames) {
    assert.ok(bytes.byteLength <= HOME_LANE_MAX_FRAME_BYTES);
    state = applyHomeLaneFrame(state!, parse(bytes));
    assert.ok(state);
  }
  assert.equal(state!.view?.coins.size, 80);
  assert.equal(state!.view?.seq, 3);
  assert.deepEqual(homeLaneRows(state!.view!, "1h").map((each) => each.i), order["1h"]);
});

test("deltas apply in sequence; a gap asks for a new snapshot", () => {
  let state = applyHomeLaneFrame(EMPTY_HOME_LANE, parse(encodeHomeLaneFrames("new", 1, { whole: true, add: coins.slice(0, 3), order })[0]!))!;
  const moved = { ...stat(0), k: stat(0).k + 5, m: "1.00", h: null };
  const [delta] = encodeHomeLaneFrames("new", 2, { stat: [{ ...moved, i: 0 }], drop: [2], add: [coin(5)] });
  state = applyHomeLaneFrame(state, parse(delta!))!;
  assert.equal(state.view?.coins.get(0)?.s.m, "1.00");
  // A frame without holders keeps the last known count.
  assert.equal(state.view?.coins.get(0)?.s.h, stat(0).h);
  assert.equal(state.view?.coins.has(2), false);
  assert.equal(state.view?.coins.has(5), true);
  const [skipped] = encodeHomeLaneFrames("new", 9, { drop: [1] });
  assert.equal(applyHomeLaneFrame(state, parse(skipped!)), null);
  assert.deepEqual(encodeHomeLaneFrames("new", 3, {}), []);
});

test("every list in a frame keeps the schema's 80 cap: a long drop splits and still applies", () => {
  const many = Array.from({ length: 200 }, (_, i) => coin(i));
  let state = applyHomeLaneFrame(EMPTY_HOME_LANE, parse(encodeHomeLaneFrames("graduated", 1, { whole: true, add: coins, order })[0]!))!;
  const frames = encodeHomeLaneFrames("graduated", 2, { drop: coins.map((each) => each.i).concat(Array.from({ length: 150 }, (_, i) => 1_000 + i)), add: many.slice(100, 120) });
  assert.ok(frames.length >= 3, `${frames.length} frames`);
  for (const bytes of frames) state = applyHomeLaneFrame(state, parse(bytes))!;
  assert.equal(state.view?.seq, 1 + frames.length);
  assert.deepEqual([...state.view!.coins.keys()].toSorted((a, b) => a - b), many.slice(100, 120).map((each) => each.i));
});

test("a coin_stats frame becomes cents, and a missing window stays out", () => {
  const lane = homeLaneStatOf({
    type: "coin_stats", coin: coins[0]!.coin, pool_key: coins[0]!.pool!, checkpoint: 9, timestamp_ms: 10, cursor: "0:0:0", provenance: null,
    market: { market_cap_usd: "1234.56789", change_24h_bps: "-15" }, holders: 3, progress_bps: 100,
    windows: { "1h": { volume_usd: "99.999", buys: 1, sells: 0, buy_quote: "1000", sell_quote: "0", net_quote_flow: null, change_bps: "7" } },
  } as Parameters<typeof homeLaneStatOf>[0]);
  assert.equal(lane.m, "1234.56");
  assert.equal(lane.c, -15);
  assert.deepEqual(lane.w, { "1h": ["99.99", 7] });
  assert.equal(homeLaneLaunchId(coins[0]!), coins[0]!.pool!.slice("blast_curve:".length));
});

test("an older stat never replaces a newer one, and a curve never goes back", () => {
  const newer = { ...stat(1), l: "migration_ready" as const };
  assert.equal(mergeHomeLaneStat(newer, stat(0)), newer);
  const next = mergeHomeLaneStat(newer, { ...stat(1), k: newer.k + 1, l: "live" });
  assert.equal(next.l, "migration_ready");
});
