import assert from "node:assert/strict";
import { test } from "node:test";

import { listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import { coinStatsFrameSchema } from "../../launchpad-contract/market-stream.ts";
import { createQuoteOf } from "./create.ts";
import {
  homeLaneCoinSchema, homeLaneLaunchOf, EMPTY_HOME_LANE, HOME_LANE_MAX_FRAME_BYTES, advanceHomeLaneStat, applyHomeLaneFrame, encodeHomeLaneFrames, homeLaneFrameSchema, homeLaneRows,
  homeLaneLaunchId, homeLanesOf, homeLanesSnapshotSchema, homeLaneStatOf, mergeHomeLaneStat, type HomeLaneCoin, type HomeLaneFrame, type HomeLaneState, type HomeLaneStat,
} from "./home-lanes-wire.ts";
import type { AppHome, AppHomeCoin } from "./app-home.ts";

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

const frameOf = () => ({ type: "coin_stats", coin: coins[0]!.coin, pool_key: coins[0]!.pool!, checkpoint: 9, timestamp_ms: 10, cursor: "0:0:0", provenance: null });

test("a coin_stats frame becomes cents, and a missing window stays out", () => {
  const lane = homeLaneStatOf({
    type: "coin_stats", coin: coins[0]!.coin, pool_key: coins[0]!.pool!, checkpoint: 9, timestamp_ms: 10, cursor: "0:0:0", provenance: null,
    market: { market_cap_usd: "1234.56789", change_24h_bps: "-15" }, holders: 3, progress_bps: 100,
    windows: { "1h": { volume_usd: "99.999", buys: 1, sells: 0, buy_quote: "1000", sell_quote: "0", net_quote_flow: null, change_bps: "7" } },
  } as Parameters<typeof homeLaneStatOf>[0]);
  assert.equal(lane.m, "1234.56");
  assert.equal(lane.c, -15);
  assert.deepEqual(lane.w, { "1h": ["99.99", 7] });
  const padded = (value: string) => homeLaneStatOf({ ...frameOf(), market: { market_cap_usd: value, change_24h_bps: null } } as Parameters<typeof homeLaneStatOf>[0]).m;
  assert.deepEqual(["0012.345", "0", "0.5", "7", "-1", "1e3", "1.", "x"].map(padded), ["12.34", "0", "0.5", "7", null, null, null, null]);
  assert.equal(homeLaneLaunchId(coins[0]!), coins[0]!.pool!.slice("blast_curve:".length));
});

test("an older stat never replaces a newer one, and a curve never goes back", () => {
  const newer = { ...stat(1), l: "migration_ready" as const };
  assert.deepEqual(mergeHomeLaneStat(newer, stat(0)), { ...newer, p: 10_000 }, "the kept stat still fills a ready ring");
  assert.equal(mergeHomeLaneStat(undefined, { ...stat(0), l: "migrated", p: 9_000 }).p, 10_000, "so does a first one");
  const live = { ...stat(1), l: "live" as const };
  assert.equal(mergeHomeLaneStat(live, stat(0)), live);
  const next = mergeHomeLaneStat(newer, { ...stat(1), k: newer.k + 1, l: "live" });
  assert.equal(next.l, "migration_ready");
});

test("a newer stat merges each window field, and a ready curve keeps a full ring", () => {
  const current = { ...stat(1), l: "migration_ready" as const, p: 10_000 };
  const next = mergeHomeLaneStat(current, { ...stat(1), k: current.k + 1, l: null, p: 9_800, w: { "1h": ["5.00", null], "5m": [null, 9] } });
  assert.deepEqual(next.w["1h"], ["5.00", current.w["1h"]![1]]);
  assert.deepEqual(next.w["5m"], [current.w["5m"]![0], 9]);
  assert.deepEqual(next.w["24h"], current.w["24h"]);
  assert.equal(next.p, 10_000);
});

test("a lifecycle frame moves a curve to the stage it reports, never past it or back", () => {
  const live = { ...stat(1), l: "live" as const };
  const ready = advanceHomeLaneStat(live, "migration_ready", live.k + 1, live.t + 1);
  assert.equal(ready.l, "migration_ready");
  assert.equal(ready.p, 10_000);
  assert.equal(advanceHomeLaneStat(ready, "migration_ready", ready.k + 1, ready.t + 1).l, "migration_ready", "a repeat does not migrate it");
  assert.equal(advanceHomeLaneStat(ready, "live", ready.k + 1, ready.t + 1).l, "migration_ready");
  assert.equal(advanceHomeLaneStat(ready, "unknown", ready.k + 1, ready.t + 1), ready);
  assert.equal(advanceHomeLaneStat(ready, "migrated", ready.k + 1, ready.t + 1).l, "migrated");
});

test("a snapshot must keep its part count, and a delta waits while one is pending", () => {
  const many = Array.from({ length: 80 }, (_, i) => coin(i));
  const parts = encodeHomeLaneFrames("graduated", 4, { whole: true, add: many, order }).map(parse);
  assert.ok(parts.length > 2, `${parts.length} parts`);
  const first = applyHomeLaneFrame(EMPTY_HOME_LANE, parts[0]!)!;
  assert.equal(applyHomeLaneFrame(first, { ...parts[1]!, part: [1, 2] }), null, "a part with another count");
  const whole = applyHomeLaneFrame(EMPTY_HOME_LANE, parse(encodeHomeLaneFrames("graduated", 3, { whole: true, add: coins, order })[0]!))!;
  const pending = applyHomeLaneFrame(whole, parts[0]!)!;
  assert.ok(pending.pending);
  const [delta] = encodeHomeLaneFrames("graduated", 4, { drop: [1] });
  assert.equal(applyHomeLaneFrame(pending, parse(delta!)), null);
  assert.ok(applyHomeLaneFrame(whole, parse(delta!)), "with nothing pending the delta applies");
});

test("a lane names the original pay coins by their raise number, never by their place, and a later one in full", () => {
  const quoteIn = (symbol: string) => homeLaneLaunchOf({
    launchId: `0x${hex(1)}`, coinType: coin(1).coin, quoteType: listedType(symbol), lifecycle: "live",
    name: "Coin", symbol: "COIN", iconUrl: null, createdAtMs: 1, graduatedAtMs: null,
    quoteRemaining: null, quoteDecimals: createQuoteOf(listedType(symbol))!.decimals, progressBps: 0, partner: null,
  }, 0, 1)?.q;
  // The list has no coin with number 3, so a place and a number differ from there on.
  assert.deepEqual(["SUI", "USDC", "BUCK", "BROOK", "vaultBTC"].map(quoteIn), [0, 1, 2, 4, 5]);
  assert.deepEqual(quoteIn("LEAF"), { t: listedType("LEAF"), s: "LEAF", d: 9 });
  assert.deepEqual(quoteIn("CENT"), { t: listedType("CENT"), s: "CENT", d: 2 });
  assert.equal(quoteIn("TEST_SUI"), undefined, "play money has no row");
  assert.equal(homeLaneCoinSchema.safeParse({ ...coin(1), q: 7 }).success, false, "an open tab knows seven numbers");
});

test("one window's read fills its own order, carries a raising presale's sale, and one figure past the limit is blank", () => {
  const opened = 1_764_000_000_000;
  const presale = {
    presale_id: `0x${hex(5)}`, coin_type: `0x${hex(6)}::kelp::KELP`, symbol: "KELP", name: "Kelp", icon_url: null, decimals: 9, lifecycle: "open", venue: "cetus",
    tradable: false, launched_ms: null, launch_id: null, graduated_ms: null, curve: null, pool_key: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
    sale: { start_ms: opened, end_ms: opened + 86_400_000, raise_target: "100000000000", raised: "73100000000", participants: 41 },
    price_as_of_ms: null, market_cap_usd: null, change_24h_bps: null, holders: null, volume_usd: "10.00", last_trade_ms: null, progress_bps: 7_310,
  } as unknown as AppHomeCoin;
  // Its sale stays on the row after the pool opens; it raises no more.
  const migrated = { ...presale, coin_type: `0x${hex(7)}::done::DONE`, lifecycle: "migrated", launched_ms: opened + 90_000_000, progress_bps: null,
    market_cap_usd: `${"9".repeat(41)}.00`, change_24h_bps: 1_999_990_000, volume_usd: "1e+21" } as AppHomeCoin;
  const board = { clock_ms: opened + 5, columns: { new: [], graduating: [presale], graduated: [migrated] } } as unknown as AppHome;
  const { lanes } = homeLanesSnapshotSchema.parse({ kind: "home_lanes", revision: 1, clock_ms: board.clock_ms, lanes: homeLanesOf({ "24h": board }, board.clock_ms) });
  assert.deepEqual(lanes.graduating.order, { "5m": [], "1h": [], "6h": [], "24h": [0] });
  const [raising] = lanes.graduating.coins;
  assert.deepEqual(raising?.r, ["73100000000", "100000000000", 41, opened, opened + 86_400_000]);
  assert.deepEqual([raising?.born, raising?.s.p, raising?.sale], [opened, 7_310, presale.presale_id]);
  const [done] = lanes.graduated.coins;
  assert.deepEqual([done?.r, done?.born, done?.s.m, done?.s.c, done?.s.w["24h"]], [undefined, opened + 90_000_000, null, null, [null, null]]);
});

test("a paid coin its column leaves out joins that lane's coins and none of its orders, within the lane's 80 coins", () => {
  const row = (n: number, over: Partial<AppHomeCoin> = {}) => ({
    presale_id: null, coin_type: `0x${hex(n)}::coin::COIN`, symbol: `C${n}`, name: `Coin ${n}`, icon_url: null, decimals: 9, lifecycle: "migrated", venue: "blast_curve",
    tradable: true, launched_ms: n, launch_id: null, graduated_ms: null, curve: { lifecycle: "live", progress_bps: 1_000, quote_remaining: null }, pool_key: null,
    quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null, price_as_of_ms: null, market_cap_usd: null, change_24h_bps: null, holders: null, volume_usd: null,
    last_trade_ms: null, progress_bps: 1_000, ...over,
  }) as unknown as AppHomeCoin;
  const read = (fresh: readonly AppHomeCoin[], promoted: readonly AppHomeCoin[]) =>
    ({ clock_ms: 5, columns: { new: fresh, graduating: [], graduated: [] }, promoted }) as unknown as AppHome;
  const listed = row(1);
  const ready = row(3, { curve: { lifecycle: "migration_ready", progress_bps: 10_000, quote_remaining: null }, progress_bps: null });
  const gone = row(4, { curve: { lifecycle: "migrated", progress_bps: 10_000, quote_remaining: null }, progress_bps: null });
  const lanes = homeLanesOf({ "24h": read([listed], [row(2), listed, ready, gone]) }, 5);
  assert.deepEqual(lanes.new.coins.map(({ i, sym }) => [i, sym]), [[0, "C1"], [1, "C2"]]);
  assert.deepEqual(lanes.new.order["24h"], [0]);
  assert.deepEqual([lanes.graduating.coins.map(({ sym }) => sym), lanes.graduating.order["24h"]], [["C3"], []]);
  assert.deepEqual([lanes.graduated.coins.map(({ sym }) => sym), lanes.graduated.order["24h"]], [["C4"], []]);
  const twenty = (from: number) => Array.from({ length: 20 }, (_, i) => row(from + i));
  const full = homeLanesOf({ "5m": read(twenty(100), []), "1h": read(twenty(200), []), "6h": read(twenty(300), []), "24h": read(twenty(400), [row(2)]) }, 5);
  assert.equal(full.new.coins.length, 80);
  homeLanesSnapshotSchema.parse({ kind: "home_lanes", revision: 1, clock_ms: 5, lanes: full });
  // Sui allows names of 128 characters, so a type can be longer than the 320 the stream takes.
  const long = row(5, { coin_type: `0x${hex(5)}::${"m".repeat(126)}::${"C".repeat(126)}` });
  const kept = homeLanesOf({ "24h": read([long, listed], [long, row(2)]) }, 5);
  assert.deepEqual([kept.new.coins.map(({ sym }) => sym), kept.new.order["24h"]], [["C1", "C2"], [0]], "one long type never stops the lanes");
});

/** A frame parsed as the relay parses it. Without `unpriced` it is of today's server, which does not send the field. */
const dayFrame = (at: number, day: { trades: number; usd: string | null; unpriced?: number }, volume24h?: { usd?: string | null; usd_complete?: boolean }) => {
  const window = { trades: day.trades, volume_usd: day.usd, change_bps: "5", ...(day.unpriced === undefined ? {} : { unpriced: day.unpriced }) };
  return coinStatsFrameSchema.parse({
    type: "coin_stats", coin: `0x${"a".repeat(64)}::froggy::FROGGY`, pool_key: `blast_curve:0x${"b".repeat(64)}`, cursor: `${at}:0:0:0`, checkpoint: at, timestamp_ms: at,
    provenance: null, windows: { "1h": window, "24h": window }, ...(volume24h ? { volume_24h: volume24h } : {}),
  });
};
const NOTHING_PRICED = { usd: null, usd_complete: false };
const WHOLE = mergeHomeLaneStat(undefined, homeLaneStatOf(dayFrame(1, { trades: 4, usd: "242.50", unpriced: 0 }, { usd: "242.50", usd_complete: true })));
const after = (...frame: Parameters<typeof dayFrame>) => mergeHomeLaneStat(WHOLE, homeLaneStatOf(dayFrame(...frame))).w["24h"];

test("a trade without a dollar price leaves the day's volume at its priced part, not at the last one said", () => {
  const partly = mergeHomeLaneStat(WHOLE, homeLaneStatOf(dayFrame(2, { trades: 6, usd: null, unpriced: 1 }, { usd: "251.009", usd_complete: false })));
  assert.deepEqual(partly.w["24h"], ["251.00", 5]);
  assert.deepEqual(partly.w["1h"], ["242.50", 5], "no other window has such a sum");
  const left = mergeHomeLaneStat(partly, homeLaneStatOf(dayFrame(3, { trades: 1, usd: null, unpriced: 1 }, NOTHING_PRICED)));
  assert.deepEqual(left.w["24h"], ["0", 5], "the last priced trade left the day and a trade without a price is still in it");
  assert.deepEqual(mergeHomeLaneStat(left, homeLaneStatOf(dayFrame(4, { trades: 2, usd: null, unpriced: 1 }, { usd: "3.10", usd_complete: false }))).w["24h"], ["3.10", 5]);
  assert.deepEqual(homeLaneStatOf(dayFrame(4, { trades: 0, usd: null, unpriced: 0 }, { usd: "0", usd_complete: true })).w["24h"], [null, 5], "a day without a trade reads as before");
  assert.deepEqual(after(5, { trades: 6, usd: "250", unpriced: 0 }, { usd: "300", usd_complete: true }), ["250", 5], "the window's own total comes first");
});

test("a frame that does not count its unpriced trades reads as it always did", () => {
  const today = { trades: 2, usd: null };
  assert.deepEqual(after(2, today, { usd: "35.00", usd_complete: false }), ["242.50", 5], "a priced swap on another pool is not the day's volume");
  assert.deepEqual(after(2, today, NOTHING_PRICED), ["242.50", 5]);
});

test("a day is 0 only when every trade in it is said to have no price", () => {
  const unpriced = { trades: 2, usd: null, unpriced: 2 };
  assert.deepEqual(after(2, unpriced, NOTHING_PRICED), ["0", 5]);
  for (const missing of [undefined, {}, { usd_complete: false }, { usd: null }, { usd: null, usd_complete: true }]) {
    assert.deepEqual(after(2, unpriced, missing), ["242.50", 5], JSON.stringify(missing));
  }
  assert.deepEqual(after(2, { ...unpriced, unpriced: 1 }, NOTHING_PRICED), ["242.50", 5], "one of the two has a price");
});
