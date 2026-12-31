import assert from "node:assert/strict";
import { test } from "node:test";

import { listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import { createQuoteOf } from "./create.ts";
import {
  EMPTY_HOME_LANE, HOME_LANE_MAX_FRAME_BYTES, advanceHomeLaneStat, applyHomeLaneFrame, encodeHomeLaneFrames, encodeHomeLaneVariants, homeLaneBucketsOf, homeLaneFrameSchema,
  homeLaneCoinOf, homeLaneCoinSchema, homeLaneLaunchId, homeLaneLaunchOf, homeLaneRollAt, homeLaneRows, homeLaneStatOf, mergeHomeLaneStat, rolledHomeLaneTrades, rolledHomeLaneVolume, rollHomeLaneStat, withHomeLaneObservations,
  type HomeLaneCoin, type HomeLaneFrame, type HomeLaneState, type HomeLaneStat,
} from "./home-lanes.ts";
import { coinStatsFrameSchema } from "../../launchpad-contract/market-stream.ts";
import { volumeWindowStartMs } from "./home.ts";
import type { AppHomeCoin } from "./app-home.ts";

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

test("a newer stat replaces each window it has, its unknowns included, and a ready curve keeps a full ring", () => {
  const current = { ...stat(1), l: "migration_ready" as const, p: 10_000 };
  const next = mergeHomeLaneStat(current, { ...stat(1), k: current.k + 1, l: null, p: 9_800, w: { "1h": ["5.00", null], "5m": [null, 9] } });
  assert.deepEqual(next.w["1h"], ["5.00", null], "the older move is not this moment's");
  assert.deepEqual(next.w["5m"], [null, 9]);
  assert.deepEqual([next.w["24h"], next.c], [current.w["24h"], current.c], "a window it lacks stays");
  const day = mergeHomeLaneStat(next, { ...stat(2), k: next.k + 1, c: null, w: { "24h": [null, null] } });
  assert.deepEqual([day.w["24h"], day.c], [[null, null], null], "a day window that lost its price has no move, nor an older one");
  assert.equal(next.p, 10_000);
});

test("an older holder count can still carry a later start of continuous holder history", () => {
  const current = { ...stat(0), h: 12, ht: 110, hk: 110, hs: 20 };
  const older = { ...stat(0), h: 11, ht: 105, hk: 105, hs: 100 };
  const merged = withHomeLaneObservations(current, older);
  assert.deepEqual([merged.h, merged.ht, merged.hk, merged.hs], [12, 110, 110, 100]);
});

test("short-window volume keeps its own observation and only reaches clients that accept it", () => {
  const recent = { ...stat(0), rv: ["14.25", false, 9, 10] } satisfies HomeLaneStat;
  const current = mergeHomeLaneStat(recent, stat(1));
  assert.deepEqual(current.rv, recent.rv);
  const earlierWindow = { ...stat(1), k: current.k + 1, rv: ["3", true, 10, 9] } satisfies HomeLaneStat;
  const earlierCheckpoint = { ...earlierWindow, rv: ["4", true, 8, 11] } satisfies HomeLaneStat;
  const later = { ...earlierWindow, rv: ["15", true, 10, 11] } satisfies HomeLaneStat;
  for (const crossed of [earlierWindow, earlierCheckpoint]) {
    assert.deepEqual(withHomeLaneObservations(current, crossed).rv, recent.rv);
    assert.deepEqual(mergeHomeLaneStat(current, crossed).rv, recent.rv);
  }
  assert.deepEqual(mergeHomeLaneStat(current, later).rv, later.rv);
  const variants = encodeHomeLaneVariants("new", 1, {
    add: [{ ...coins[0]!, s: current }],
    stat: [{ ...recent, i: coins[1]!.i }],
  });
  for (const [format, bytes] of Object.entries(variants)) {
    const frame = parse(bytes[0]!);
    const expected = format === "recentVolume" || format === "rowStats" || format === "traderStats" ? recent.rv : undefined;
    assert.deepEqual(frame.add?.[0]?.s.rv, expected, format);
    assert.deepEqual(frame.stat?.[0]?.rv, expected, format);
  }
});

test("a lifecycle frame moves a curve to the stage it reports, never past it or back", () => {
  const live = { ...stat(1), l: "live" as const };
  const ready = advanceHomeLaneStat(live, "migration_ready");
  assert.equal(ready.l, "migration_ready");
  assert.equal(ready.p, 10_000);
  assert.equal(advanceHomeLaneStat(ready, "migration_ready").l, "migration_ready", "a repeat does not migrate it");
  assert.equal(advanceHomeLaneStat(ready, "live").l, "migration_ready");
  assert.equal(advanceHomeLaneStat(ready, "unknown"), ready);
  assert.equal(advanceHomeLaneStat(ready, "migrated").l, "migrated");
});

// This fails if a stage frame stamps its own checkpoint on the stat: the market figures observed at
// that checkpoint would then read as old and the lane would keep the previous buckets.
test("a lifecycle frame keeps the market figures' checkpoint, so the same checkpoint's stats still land", () => {
  const read = { ...stat(1), k: 0, t: 1_100, l: "live" as const };
  const ready = advanceHomeLaneStat(read, "migration_ready");
  assert.deepEqual([ready.k, ready.t], [0, 1_100]);
  const stats = { ...stat(2), k: 10, t: 1_000, l: "live" as const };
  const merged = mergeHomeLaneStat(ready, stats);
  assert.deepEqual(merged.w, stats.w);
  assert.equal(merged.l, "migration_ready");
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

test("a lane names a pay coin by its raise number, never by its place in the list", () => {
  const quoteIn = (symbol: string) => homeLaneLaunchOf({
    launchId: `0x${hex(1)}`, coinType: coin(1).coin, quoteType: listedType(symbol), lifecycle: "live",
    name: "Coin", symbol: "COIN", iconUrl: null, createdAtMs: 1, graduatedAtMs: null,
    quoteRemaining: null, quoteDecimals: createQuoteOf(listedType(symbol))!.decimals, progressBps: 0, partner: null,
  }, 0, 1)?.q;
  // The list has no coin with number 3, so a place and a number differ from there on.
  assert.deepEqual(["SUI", "USDC", "BUCK", "BROOK", "vaultBTC", "LEAF", "SOLO"].map(quoteIn), [0, 1, 2, 4, 5, 7, 10]);
  assert.equal(quoteIn("TEST_SUI"), undefined, "play money has no row");
});

test("trade counts and the dev wallet stream on the row and only reach clients that accept them", () => {
  const lane = homeLaneStatOf({
    ...frameOf(), checkpoint: 9, timestamp_ms: 10,
    windows: { "5m": { buys: 3, sells: 1 }, "1h": { volume_usd: "5" } },
    window_24h: { buys: 40, sells: 12 },
    health: { holders: 7, dev_bps: 1_250, dev_sold: true },
  } as Parameters<typeof homeLaneStatOf>[0]);
  assert.deepEqual(lane.n, { "5m": [3, 1], "24h": [40, 12] }, "a window without both sides stays out; 24h falls back to window_24h");
  assert.deepEqual(lane.dw, [1_250, true]);
  assert.equal(lane.nt, 10, "counts carry their own time");
  const next = mergeHomeLaneStat(lane, { ...stat(0), k: 10, t: 11, n: { "5m": [4, 1] }, nt: 11, dw: [null, false] });
  assert.deepEqual([next.n, next.nt], [{ "5m": [4, 1] }, 11], "newer counts replace the set: a window they lack is not kept with a new time");
  assert.deepEqual(next.dw, [1_250, false], "an unknown dev field keeps the last known");
  assert.deepEqual(mergeHomeLaneStat(next, { ...stat(0), k: 11, t: 99, dw: [null, null] }).dw, [null, null]);
  assert.deepEqual(mergeHomeLaneStat(next, { ...stat(0), k: 11, t: 99, dw: [460, null] }).dw, [460, null], "a new Dev's share never keeps the launcher's sale");
  const later = mergeHomeLaneStat(next, { ...stat(0), k: 11, t: 99 });
  assert.deepEqual([later.n, later.nt], [next.n, 11], "a stat without counts moves on in time, its counts do not");
  const variants = encodeHomeLaneVariants("new", 1, { stat: [{ ...stat(0), n: lane.n, nt: lane.nt, dw: lane.dw, i: 0 }] });
  for (const [format, bytes] of Object.entries(variants)) {
    const frame = parse(bytes[0]!);
    assert.deepEqual([frame.stat?.[0]?.n, frame.stat?.[0]?.dw], format === "rowStats" || format === "traderStats" ? [lane.n, lane.dw] : [undefined, undefined], format);
    assert.equal(frame.stat?.[0]?.nt, format === "rowStats" || format === "traderStats" ? lane.nt : undefined, format);
  }
});

test("the row's flame reaches only clients that accept row stats", () => {
  const variants = encodeHomeLaneVariants("new", 1, { add: [{ ...coin(0), f: 1 }] });
  for (const [format, bytes] of Object.entries(variants)) {
    assert.equal(parse(bytes[0]!).add?.[0]?.f, format === "rowStats" || format === "traderStats" ? 1 : undefined, format);
  }
});

test("holder health, liquidity, fees and curve flow stream in dollars, and reach only trader-stats clients", () => {
  // A SUI quote at $3.4521 (price 345210000, expo -8) with 9 decimals.
  const quote = { quote_usd: { price: "345210000", expo: -8, publish_time: 1, age_ms: 0 }, quote_decimals: "9" };
  const lane = homeLaneStatOf({
    ...frameOf(), ...quote, checkpoint: 9, timestamp_ms: 10, liquidity_quote: "2000000000000",
    windows: { "5m": { buyers: 4, sellers: 2, net_quote_flow: "-1500000000" }, "1h": { buyers: 9, sellers: 3, net_quote_flow: "12000000000" }, "6h": { volume_usd: "5" } },
    health: { holders: 7, top10_bps: 1_800, sniper_bps: 400, insider_bps: 100, bundled_bps: null, fees_quote: "3000000000" },
  } as Parameters<typeof homeLaneStatOf>[0]);
  assert.deepEqual([lane.t10, lane.sn, lane.ib, lane.bb], [1_800, 400, 100, null]);
  assert.equal(lane.lq, "6904.20", "2,000 SUI of curve liquidity");
  assert.equal(lane.lqt, 10, "the amount carries its own time");
  assert.equal(lane.fe, "10.35", "3 SUI of fees, cut to the cent");
  assert.deepEqual(lane.fl, { "5m": [4, 2, "-5.17"], "1h": [9, 3, "41.42"] }, "net buy is signed; a window without flow stays out");
  assert.equal(lane.flt, 10, "flow carries its own time");
  const usdc = { quote_usd: { price: "99980000", expo: -8, publish_time: 1, age_ms: 0 }, quote_decimals: "6" };
  const small = homeLaneStatOf({ ...frameOf(), ...usdc, liquidity_quote: "1234567", windows: { "5m": { buyers: 1, sellers: 1, net_quote_flow: "-4000" } } } as Parameters<typeof homeLaneStatOf>[0]);
  assert.deepEqual([small.lq, small.fl?.["5m"]?.[2]], ["1.23", "0.00"], "a 6-decimal quote; a net sell under a cent shows 0.00, never -0.00");
  const unpriced = homeLaneStatOf({ ...frameOf(), liquidity_quote: "5", windows: { "5m": { buyers: 1, sellers: 0, net_quote_flow: "7" } } } as Parameters<typeof homeLaneStatOf>[0]);
  assert.deepEqual([unpriced.lq, unpriced.fl], [null, { "5m": [1, 0, null] }], "no quote price, no dollars");
  // Past the curve the frame has no curve flow, but the tape's bought and sold over every pool give the net.
  const graduated = homeLaneStatOf({ ...frameOf(), ...quote, windows: {
    "5m": { buyers: null, sellers: null, net_quote_flow: null, buy_quote: "3000000000", sell_quote: "1500000000" },
    "1h": { buyers: 9, sellers: 3, net_quote_flow: "12000000000", buy_quote: "1000000000", sell_quote: "4000000000" },
  } } as Parameters<typeof homeLaneStatOf>[0]);
  assert.deepEqual(graduated.fl, { "5m": [null, null, "5.17"], "1h": [9, 3, "-10.35"] }, "the tape's net wins over the curve's");
  assert.equal(homeLaneStatOf(frameOf() as Parameters<typeof homeLaneStatOf>[0]).t10, undefined, "a frame without health says nothing");

  const next = mergeHomeLaneStat(lane, { ...stat(0), k: 10, t: 11, t10: 1_900 });
  assert.deepEqual([next.t10, next.sn, next.lq, next.lqt, next.fl, next.flt], [1_900, 400, lane.lq, 10, lane.fl, 10], "a newer frame updates what it carries and keeps the rest");
  const older = mergeHomeLaneStat(next, { ...stat(0), k: 8, t: 9, t10: 100, lq: null, fl: { "5m": [0, 0, "0"] }, flt: 9 });
  assert.deepEqual([older.t10, older.lq, older.fl, older.flt], [1_900, lane.lq, lane.fl, 10], "an older frame never overwrites trader stats");
  assert.equal(mergeHomeLaneStat(next, { ...stat(0), k: 13, t: 13, lq: null }).lq, null, "graduation: a newer frame off the curve clears liquidity");
  const undated = mergeHomeLaneStat(next, { ...stat(0), k: 12, t: 12, lq: "3" });
  assert.deepEqual([undated.lq, undated.lqt], ["3", 12], "an amount that is not dated is as old as its own update");
  const kept = mergeHomeLaneStat(undated, { ...stat(0), k: 13, t: 40 });
  assert.deepEqual([kept.lq, kept.lqt, kept.t], ["3", 12, 40], "and keeps that time under a later update without it");
  const flow = mergeHomeLaneStat(next, { ...stat(0), k: 12, t: 12, fl: { "5m": [1, 0, "2.00"] } });
  assert.deepEqual([flow.fl, flow.flt], [{ "5m": [1, 0, "2.00"] }, 12], "nor does a flow take the time of the one before it");
  assert.equal(mergeHomeLaneStat(flow, { ...stat(0), k: 13, t: 40 }).flt, 12);
  assert.equal(mergeHomeLaneStat(next, { ...stat(0), k: 12, t: 12, sn: null }).sn, null, "a known-unknown replaces a value");

  const variants = encodeHomeLaneVariants("graduated", 1, { add: [{ ...coin(0), s: { ...stat(0), t10: 1_800, fl: lane.fl } }], stat: [{ ...stat(1), lq: "1", i: 1 }] });
  for (const [format, bytes] of Object.entries(variants)) {
    const frame = parse(bytes[0]!);
    const traders = format === "traderStats";
    assert.deepEqual([frame.add?.[0]?.s.t10, frame.add?.[0]?.s.fl, frame.stat?.[0]?.lq], traders ? [1_800, lane.fl, "1"] : [undefined, undefined, undefined], format);
  }
});

test("lane schemas ignore fields they do not know, so the feed can add one without breaking open tabs", () => {
  const [bytes] = encodeHomeLaneFrames("new", 1, { stat: [{ ...stat(0), i: 0 }] });
  const text = decoder.decode(bytes!);
  const wire = JSON.parse(text.slice(text.indexOf("data: ") + 6));
  const parsed = homeLaneFrameSchema.parse({ ...wire, later: 1, stat: [{ ...wire.stat[0], later: true }] });
  assert.equal(parsed.stat?.[0]?.k, stat(0).k);
  assert.ok(!("later" in parsed) && !("later" in parsed.stat![0]!), "unknown fields are dropped, not kept");
});

test("a bad newer health field drops alone and keeps the block's older fields", () => {
  const parsed = coinStatsFrameSchema.parse({
    ...frameOf(), cursor: "1:0:0:0", lifecycle: null, price: null, market_cap: null, quote_usd: null, holders: 7, progress_bps: null, liquidity_quote: null,
    health: { holders: 7, top10_bps: "1800", dev_bps: "500", dev_sold: false, sniper_bps: "300", insider_bps: "not bps", bundled_bps: "20000", fees_quote: "x" },
  });
  const lane = homeLaneStatOf(parsed);
  assert.deepEqual([lane.t10, lane.sn, lane.dw, lane.ib, lane.bb, lane.fe], [1_800, 300, [500, false], undefined, undefined, undefined]);
});

/** The reader's example (blast-infra docs/api.md `ws_coin_stats`): three minutes and two slices at 1790235061218. */
const ROLL_AT = 1_790_235_061_218;
const MINUTE = 1_790_235_060_000;
const sums = (usd: string | null, trades = 1) => ({ volume_quote: "1", volume_usd: usd, buys: trades, sells: 0, trades, net_quote_flow: "1" });
const rolling = (over: Record<string, unknown> = {}) => coinStatsFrameSchema.parse({
  ...frameOf(), checkpoint: 326_274_009, timestamp_ms: ROLL_AT, cursor: "326274009:3:4294967295:2", lifecycle: "live", price: null, market_cap: null,
  quote_usd: null, holders: 211, progress_bps: 866, liquidity_quote: null,
  windows: {
    "1m": { ...sums("6.9042"), change_bps: "412", slices: [{ slice_ms: MINUTE - 40_000, ...sums("10.3563") }, { slice_ms: MINUTE, ...sums("6.9042") }] },
    "5m": {
      ...sums("41.4252", 4), change_bps: "412",
      minutes: [{ minute_ms: MINUTE - 120_000, ...sums("24.1647", 2) }, { minute_ms: MINUTE - 60_000, ...sums("10.3563") }, { minute_ms: MINUTE, ...sums("6.9042") }],
    },
    "1h": { ...sums("179.5092", 18), change_bps: "1630" },
  },
  ...over,
});

test("short windows roll with the clock: a minute counts through minute_ms + 300000, a slice until slice_ms + 60000", () => {
  const stat = homeLaneStatOf(rolling());
  const buckets = homeLaneBucketsOf(rolling());
  assert.deepEqual(stat.w["5m"], ["41.42", 412], "the minutes sum exactly, then cut to the cent (24.16 + 10.35 + 6.90 would be 41.41)");
  assert.deepEqual(stat.w["1m"], ["17.26", 412], "both slices are in the last 60 s");
  assert.deepEqual(stat.wu, { "5m": MINUTE + 300_000, "1m": MINUTE + 59_999 });
  const at = (nowMs: number) => rollHomeLaneStat(stat, buckets, nowMs).w;
  assert.equal(rollHomeLaneStat(stat, buckets, ROLL_AT), stat, "nothing left yet: the same stat");
  assert.deepEqual(at(MINUTE - 40_000 + 59_999)["1m"], ["17.26", 412], "a slice still counts 59,999 ms after it starts");
  assert.deepEqual(at(MINUTE - 40_000 + 60_000)["1m"], ["6.90", 412], "and leaves at slice_ms + 60000");
  assert.deepEqual(at(MINUTE - 120_000 + 300_000)["5m"], ["41.42", 412], "a minute still counts at minute_ms + 300000");
  assert.deepEqual(at(MINUTE - 120_000 + 300_001)["5m"], ["17.26", 412], "and leaves once the clock passes it; 10.35 + 6.90 would be 17.25");
  assert.deepEqual(at(MINUTE + 300_000)["5m"], ["6.90", 412]);
  assert.deepEqual(at(MINUTE + 300_001)["5m"], ["0", 412], "the last minute gone: no trades, zero volume, the move kept");
  assert.deepEqual(at(MINUTE + 60_000)["1m"], ["0", 412]);
  assert.equal(homeLaneRollAt(buckets, ROLL_AT), MINUTE - 40_000 + 60_000, "the next roll is the first slice leaving");
  assert.equal(homeLaneRollAt(buckets, MINUTE + 300_000), MINUTE + 300_001);
  assert.equal(homeLaneRollAt(buckets, MINUTE + 300_001), undefined, "nothing left to leave");
  const unpriced = homeLaneBucketsOf(rolling({ windows: { "5m": { ...sums(null, 2), minutes: [{ minute_ms: MINUTE, ...sums(null, 2) }, { minute_ms: MINUTE - 60_000, ...sums("0", 0) }] } } }));
  assert.deepEqual(unpriced.w["5m"], [[MINUTE + 300_000, null, 2, 0]], "a minute with no trade (net flow only) is no bucket");
  assert.deepEqual(rollHomeLaneStat({ ...stat, wu: { "5m": MINUTE + 300_000 } }, unpriced, ROLL_AT).w["5m"], [null, 412], "trades none of which is priced: unknown, not zero");
  const unowned = { ...stat, wu: undefined };
  assert.equal(rollHomeLaneStat(unowned, buckets, MINUTE + 300_001), unowned, "a window the stream's buckets do not own is left alone");
  assert.equal(rollHomeLaneStat({ ...stat, wu: { "5m": MINUTE } }, buckets, MINUTE + 300_001).w["5m"], stat.w["5m"], "nor one another frame's buckets set");
});

test("a short window with a trade that has no price shows no dollars, counts it, and shows dollars again once it left", () => {
  // Under a cent of priced volume cuts to "0.00", which would read as a window known to be empty.
  const priced = { ...sums("0.004"), unpriced: 0 }, without = { ...sums(null), buys: 0, sells: 1, unpriced: 1 };
  const buckets = (first: object, last: object) => homeLaneBucketsOf(rolling({ windows: { "5m": { ...sums("0.004", 2), minutes: [
    { minute_ms: MINUTE - 60_000, ...first }, { minute_ms: MINUTE, ...last },
  ] } } })).w["5m"]!;
  const early = MINUTE + 240_000, later = early + 1;
  const mixed = buckets(without, priced);
  assert.deepEqual([rolledHomeLaneVolume(mixed, early), rolledHomeLaneTrades(mixed, early)], [null, { buys: 1, sells: 1 }]);
  assert.deepEqual([rolledHomeLaneVolume(mixed, later), rolledHomeLaneTrades(mixed, later)], ["0.00", { buys: 1, sells: 0 }]);
  assert.equal(rolledHomeLaneVolume(buckets({ ...without, volume_usd: "100" }, priced), early), null, "the priced part of a minute is no total");
  assert.deepEqual([rolledHomeLaneVolume(mixed, MINUTE + 300_001), rolledHomeLaneTrades(mixed, MINUTE + 300_001)], ["0", { buys: 0, sells: 0 }]);
  const { buys, sells, ...uncounted } = priced;
  assert.equal(rolledHomeLaneTrades(buckets(uncounted, priced), early), null, `a minute that does not say its ${buys} buys and ${sells} sells leaves the count unknown`);
});

test("the net is of the dollars of each trade's own time, unknown while a side has a trade without a price", () => {
  // Two SUI bought at $1 each, 1.5 SUI sold at $2 each: a dollar went out, though more SUI came in.
  const quote = { quote_usd: { price: "200000000", expo: -8, publish_time: 1, age_ms: 0 }, quote_decimals: "9" };
  const net = (sides: object, window: "1m" | "5m" = "5m") => homeLaneStatOf(rolling({ ...quote, windows: {
    [window]: { ...sums("5", 2), sells: 1, buy_quote: "2000000000", sell_quote: "1500000000", ...sides },
  } })).fl?.[window]?.[2];
  assert.equal(net({ buy_usd: "2", sell_usd: "3" }), "-1");
  assert.equal(net({ buy_usd: "41.2", sell_usd: "8.055" }), "33.14", "subtracted exactly, then cut to the cent");
  assert.equal(net({ buy_usd: "1", sell_usd: "1.004" }), "0.00", "never -0.00");
  assert.equal(net({ buy_usd: null, sell_usd: "3" }), null);
  assert.equal(net({ buy_usd: "2", sell_usd: null }), null);
  assert.equal(net({}), "1.00", "a server without the dollar sides: the quote at its latest price, as before");
  assert.equal(net({ buy_usd: "2", sell_usd: "3", slices: [{ slice_ms: MINUTE, ...sums("5", 2), sells: 1 }] }, "1m"), "-1");
  assert.equal(net({ buy_usd: "2", sell_usd: "3", slices: [{ slice_ms: MINUTE - 40_000, ...sums("1") }, { slice_ms: MINUTE, ...sums("5", 2), sells: 1 }] }, "1m"), undefined,
    "the calendar minute's net is not of the 60 s the volume beside it sums");
});

test("a frame without minutes holds its 5m total until its minute plus the window, and one without slices has no last minute", () => {
  const frame = rolling({ windows: { "1m": { ...sums("6.9042"), change_bps: null }, "5m": { ...sums("41.4252", 4), change_bps: "412" } } });
  const stat = homeLaneStatOf(frame);
  const buckets = homeLaneBucketsOf(frame);
  assert.deepEqual([stat.w["5m"], stat.w["1m"]], [["41.42", 412], undefined], "the clock's minute is not the last 60 s");
  assert.deepEqual(stat.wu, { "5m": MINUTE + 300_000 }, "the docs: a quiet window has no trades once the clock passes m + L");
  assert.deepEqual(rollHomeLaneStat(stat, buckets, MINUTE + 300_001).w["5m"], ["0", 412]);
  const quiet = homeLaneStatOf(rolling({ windows: { "5m": { ...sums(null, 0), change_bps: "-5" } } }));
  assert.deepEqual([quiet.w["5m"], quiet.wu, quiet.w["1m"]], [["0", -5], undefined, undefined], "a window that counts no trade is zero; one the frame lacks stays out");
  const silent = homeLaneStatOf(rolling({ windows: { "5m": { buyers: 1, sellers: 0, net_quote_flow: "7" } } }));
  assert.deepEqual([silent.w["5m"], silent.wu], [[null, null], undefined], "a window that says nothing of its trades is not rolled");
  const badList = coinStatsFrameSchema.parse({ ...frame, windows: { ...frame.windows, "5m": { ...frame.windows!["5m"], minutes: [{ minute_ms: "x" }] } } });
  assert.deepEqual(homeLaneStatOf(badList).w["5m"], ["41.42", 412], "a list that does not parse drops alone and the totals stand");
  const badMinute = coinStatsFrameSchema.parse({ ...frame, windows: { ...frame.windows, "1m": { slices: "x", trades: "one" } } });
  assert.deepEqual(homeLaneStatOf(badMinute).w["5m"], ["41.42", 412], "a 1m block that does not parse never costs the other windows");
});

test("a coin sent whole without a market cap clears the one the lane had, and an older server's stat without one doesn't", () => {
  const held = { ...coin(0), s: { ...stat(0), k: 10, t: MINUTE, m: "80.00" } };
  const frame = (seq: number, body: object) => ({ lane: "new", seq, ...body }) as unknown as Parameters<typeof applyHomeLaneFrame>[1];
  const lane = applyHomeLaneFrame(EMPTY_HOME_LANE, frame(1, { part: [0, 1], add: [held], order }))!;
  const cap = (state: ReturnType<typeof applyHomeLaneFrame>) => { const { m, gone } = state!.view!.coins.get(0)!.s; return [m, gone]; };
  const later = (k: number, m: string | null) => ({ ...held.s, k, t: MINUTE + k, m });
  assert.deepEqual(cap(applyHomeLaneFrame(lane, frame(2, { stat: [{ i: 0, ...later(11, null) }] }))), ["80.00", undefined]);
  const lost = applyHomeLaneFrame(lane, frame(2, { add: [{ ...held, s: later(11, null) }] }))!;
  assert.deepEqual(cap(lost), [null, true]);
  assert.deepEqual(cap(applyHomeLaneFrame(lost, frame(3, { stat: [{ i: 0, ...later(12, null) }] }))), [null, true]);
  assert.deepEqual(cap(applyHomeLaneFrame(lost, frame(3, { stat: [{ i: 0, ...later(12, "81.00") }] }))), ["81.00", undefined]);
  const never = applyHomeLaneFrame(EMPTY_HOME_LANE, frame(1, { part: [0, 1], add: [{ ...held, s: later(10, null) }], order }))!;
  assert.deepEqual(cap(applyHomeLaneFrame(never, frame(2, { add: [{ ...held, s: later(11, null) }] }))), [null, undefined], "a lane that never had one says nothing of the read's");
});

test("a newer rolled window replaces the held one, an older one never does, and another newer volume ends the roll", () => {
  const rolled = homeLaneStatOf(rolling());
  const held = { ...stat(0), k: rolled.k, t: rolled.t, w: { ...stat(0).w, "5m": ["99.00", 1] as [string, number] } };
  const merged = mergeHomeLaneStat(held, rolled);
  assert.deepEqual([merged.w["5m"], merged.w["1m"], merged.wu], [rolled.w["5m"], rolled.w["1m"], rolled.wu]);
  const emptied = mergeHomeLaneStat(merged, { ...rolled, w: { "5m": [null, null] }, wu: { "5m": MINUTE + 300_000 } });
  assert.deepEqual(emptied.w["5m"], [null, null], "a rolled unknown replaces the held volume and move");
  const older = mergeHomeLaneStat(merged, { ...rolled, k: rolled.k - 1, w: { "5m": ["1.00", null] }, wu: { "5m": 1 } });
  assert.deepEqual([older.w["5m"], older.wu], [merged.w["5m"], merged.wu], "an older checkpoint keeps the newest buckets' numbers");
  const unrolled = mergeHomeLaneStat(merged, { ...stat(0), k: rolled.k + 1, t: rolled.t + 1, w: { "5m": ["2.00", null] } });
  assert.deepEqual([unrolled.w["5m"], unrolled.wu], [["2.00", null], { "1m": MINUTE + 59_999 }], "a newer volume from elsewhere is no longer rolled");
});

test("rolling windows reach only trader-stats clients; older strict clients get the frame they parse", () => {
  const rolled = homeLaneStatOf(rolling());
  const variants = encodeHomeLaneVariants("new", 1, { add: [{ ...coin(0), s: rolled }], stat: [{ ...rolled, i: 1 }] });
  for (const [format, bytes] of Object.entries(variants)) {
    const text = decoder.decode(bytes[0]!);
    const wire = JSON.parse(text.slice(text.indexOf("data: ") + 6)) as { add: { s: { w: object; wu?: unknown } }[]; stat: { w: object; wu?: unknown }[] };
    const current = format === "traderStats";
    for (const each of [wire.add[0]!.s, wire.stat[0]!]) {
      assert.equal("1m" in each.w, current, format);
      assert.equal("wu" in each, current, format);
      assert.deepEqual(Object.keys(each.w).filter((window) => window !== "1m").toSorted(), ["1h", "5m"], `${format} keeps the windows it knows`);
    }
    assert.ok(parse(bytes[0]!).add?.[0], format);
  }
  const plain = encodeHomeLaneVariants("new", 1, { stat: [{ ...stat(0), i: 1 }] });
  assert.equal(plain.rowStats[0], plain.traderStats[0], "a frame without them is encoded once");
});

test("a window's count starts where blast-infra's does: 1m at the first 10 s slice still in it, the rest at a whole minute", () => {
  const minute = 1_800_000_000_000;
  // The slice at minute − 50 s counts while slice_ms + 60 s is after the clock (minute + 15 s): the one at − 50 s does not.
  assert.equal(volumeWindowStartMs(minute + 15_000, "1m"), minute - 40_000);
  assert.equal(volumeWindowStartMs(minute + 10_000, "1m"), minute - 40_000, "a slice exactly 60 s old has left");
  assert.equal(volumeWindowStartMs(minute + 15_000, "5m"), minute - 240_000);
  assert.equal(volumeWindowStartMs(minute, "6h"), minute - 21_600_000);
});

/**
 * A frame carries a coin's quote as an index into this reader's `createQuotes`.
 * During a rolling deploy, and on a web build that is a release behind, a
 * publisher that knows eleven quotes sends index 10 to a reader that knows
 * seven — and a bound of "this build's length" failed the whole frame over one
 * coin, so the reader dropped every lane that held it and then reconnected.
 * Any index a build could grow to hold parses; the read that follows names it.
 */
test("a quote index from a newer build parses instead of failing the frame", () => {
  const future = { ...coin(0), q: 250 };
  const frames = encodeHomeLaneFrames("new", 1, { whole: true, add: [future, coin(1)], order: { "5m": [0, 1], "1h": [0, 1], "6h": [0, 1], "24h": [0, 1] } });
  const frame = parse(frames[0]!);
  assert.equal(frame.add?.length, 2, "both coins survive an index this build cannot name");
  assert.equal(frame.add?.[0]?.q, 250);
  // The quote may also arrive whole, which is how a coin outside the registry travels.
  const spelled = { ...coin(2), q: { t: "0x2::sui::SUI", s: "SUI", d: 9 } } satisfies HomeLaneCoin;
  const whole = parse(encodeHomeLaneFrames("new", 1, { whole: true, add: [spelled], order: { "5m": [2], "1h": [2], "6h": [2], "24h": [2] } })[0]!);
  assert.deepEqual(whole.add?.[0]?.q, { t: "0x2::sui::SUI", s: "SUI", d: 9 });
  // A Move type is at most 0x + 64 hex, then a module and a struct name of 128 characters each.
  const longest = { t: `0x${hex(3)}::${"m".repeat(128)}::${"S".repeat(128)}`, s: "LONG", d: 9 };
  const long = parse(encodeHomeLaneFrames("new", 1, { whole: true, add: [{ ...coin(3), q: longest }], order: { "5m": [3], "1h": [3], "6h": [3], "24h": [3] } })[0]!);
  assert.deepEqual(long.add?.[0]?.q, longest, "the longest quote address must not cost the whole frame");
});

test("a raising presale's lane coin carries its raise and opening; a migrated one graduates at its launch", () => {
  const opened = 1_764_000_000_000;
  const presale = {
    presale_id: `0x${hex(5)}`, coin_type: `0x${hex(6)}::kelp::KELP`, symbol: "KELP", name: "Kelp", icon_url: null, decimals: 9, lifecycle: "open", venue: "cetus",
    tradable: false, launched_ms: null, launch_id: null, graduated_ms: null, curve: null, pool_key: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
    sale: { start_ms: opened, end_ms: opened + 86_400_000, raise_target: "100000000000", raised: "73100000000", participants: 41 },
    price_as_of_ms: null, market_cap_usd: null, change_24h_bps: null, holders: null, volume_usd: "10.00", last_trade_ms: null, progress_bps: 7_310, activity: { window: "24h" },
  } as unknown as AppHomeCoin;
  const raising = homeLaneCoinSchema.parse(homeLaneCoinOf(presale, 0, "24h", opened + 5));
  assert.deepEqual(raising.r, ["73100000000", "100000000000", 41, opened, opened + 86_400_000]);
  assert.deepEqual([raising.born, raising.g, raising.s.p, raising.sale], [opened, undefined, 7_310, presale.presale_id]);
  const mark = (allowlisted?: boolean) => homeLaneCoinSchema.parse(homeLaneCoinOf({ ...presale, allowlisted }, 0, "24h", opened + 5)).al;
  assert.deepEqual([mark(true), mark(false), mark()], [1, 0, undefined], "an older server's sale does not say whether it has an allowlist");
  const migrated = homeLaneCoinSchema.parse(homeLaneCoinOf({ ...presale, lifecycle: "migrated", launched_ms: opened + 90_000_000, progress_bps: null }, 0, "24h", opened + 90_000_001));
  assert.deepEqual([migrated.r, migrated.born, migrated.g], [undefined, opened + 90_000_000, opened + 90_000_000]);
  const moved = (change_24h_bps: number) => homeLaneCoinSchema.parse(homeLaneCoinOf({ ...presale, change_24h_bps }, 0, "24h", opened + 5)).s.c;
  assert.deepEqual([moved(204), moved(1_999_990_000)], [204, null], "one move past the lane's limit is blank: it never stops the whole snapshot");
});
