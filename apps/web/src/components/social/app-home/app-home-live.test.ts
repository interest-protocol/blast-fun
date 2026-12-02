import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";

import {
  advanceLifecycle, launchRowOf, liveBoard, mergeStat, readStage, heldLane, extendTrail, statArrival, viewedPools, TRAIL_STEP_MS, statKey, streamHealth, visibleArrivals, type LiveStat,
} from "./app-home-live.ts";

const NOW = 1_800_000_000_000;
const ID = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function coin(n: number, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, coin_type: `${ID(n)}::c::C`, symbol: `C${n}`, launch_id: ID(n + 1000), lifecycle: "live",
    curve: { lifecycle: "live", progress_bps: 2_000, quote_remaining: null }, progress_bps: 2_000, pool_key: `blast_curve:${ID(n + 1000)}`,
    ...over,
  } as unknown as AppHomeCoin;
}

function frame(n: number, over: Partial<CoinStatsFrame> = {}): CoinStatsFrame {
  return {
    type: "coin_stats", coin: `${ID(n)}::c::C`, pool_key: `blast_curve:${ID(n + 1000)}`, checkpoint: 100, timestamp_ms: NOW, cursor: "100:0:0", provenance: null,
    lifecycle: "live", market: { market_cap_usd: "9000.00", change_24h_bps: "350" }, holders: 12, progress_bps: 2_500,
    windows: { "1h": { volume_usd: "40.00", change_bps: "120" } },
    ...over,
  } as CoinStatsFrame;
}

const stats = (entries: readonly (readonly [number, LiveStat])[]) => new Map(entries.map(([n, stat]) => [statKey(`${ID(n)}::c::C`), stat]));

test("coin_stats merge: newest checkpoint wins, holders and lifecycle never go back", () => {
  const first = mergeStat(undefined, frame(1));
  assert.deepEqual(first, { checkpoint: 100, atMs: NOW, lifecycle: "live", marketCapUsd: "9000.00", changeBps: 350, holders: 12, progressBps: 2_500, windows: { "1h": { volumeUsd: "40.00", changeBps: 120 } } });
  assert.equal(mergeStat(first, frame(1, { checkpoint: 99, holders: 1 })), first, "an older frame is ignored");
  const next = mergeStat(first, frame(1, { checkpoint: 101, holders: null, windows: undefined }));
  assert.equal(next.holders, 12, "a frame without holders keeps the last count");
  assert.deepEqual(next.windows, {});
  const migrated = { ...first, lifecycle: "migrated" };
  assert.equal(mergeStat(migrated, frame(1, { checkpoint: 102, lifecycle: "live" })).lifecycle, "migrated");
});

test("curve lifecycle frames step live → ready → migrated", () => {
  const ready = advanceLifecycle(undefined, "live", 5, NOW);
  assert.equal(ready.lifecycle, "migration_ready");
  assert.equal(ready.progressBps, 10_000);
  assert.equal(advanceLifecycle(ready, "live", 6, NOW).lifecycle, "migrated");
  assert.equal(advanceLifecycle(undefined, "migration_ready", 6, NOW).lifecycle, "migrated");
});

test("arrivals: a 40 % crossing and a migration; churn under the cut is none", () => {
  const live = { lifecycle: "live", progressBps: 3_900 };
  assert.equal(statArrival(live, { lifecycle: "live", progressBps: 4_000 }), "graduating");
  assert.equal(statArrival({ lifecycle: "live", progressBps: 4_100 }, { lifecycle: "live", progressBps: 4_500 }), null, "already past the cut");
  assert.equal(statArrival(live, { lifecycle: "live", progressBps: 3_950 }), null);
  assert.equal(statArrival({ lifecycle: "migration_ready", progressBps: 10_000 }, { lifecycle: "migrated", progressBps: 10_000 }), "graduated");
  assert.equal(statArrival({ lifecycle: "migrated", progressBps: 10_000 }, { lifecycle: "migrated", progressBps: 10_000 }), null);
  assert.deepEqual(readStage(coin(1)), { lifecycle: "live", progressBps: 2_000 });
});

test("a New launch from the stream: a live curve under the cut with a real quote and a ticker", () => {
  const row: DiscoveryRow = {
    launchId: ID(7), coinType: `${ID(8)}::m::M`, quoteType: CREATE_SUI_QUOTE_TYPE, lifecycle: "live", name: "Moon", symbol: "MOON", iconUrl: null,
    createdAtMs: NOW, graduatedAtMs: null, quoteRemaining: "5", quoteDecimals: 9, progressBps: 100, partner: null,
  } as DiscoveryRow;
  const launch = launchRowOf(row, "1h", NOW)!;
  assert.equal(launch.pool_key, `blast_curve:${ID(7)}`);
  assert.equal(launch.quote.symbol, "SUI");
  assert.equal(launch.launched_ms, NOW);
  assert.equal(launchRowOf({ ...row, quoteType: CREATE_TEST_SUI_QUOTE_TYPE }, "1h", NOW), null);
  assert.equal(launchRowOf({ ...row, progressBps: 4_000 }, "1h", NOW), null);
  assert.equal(launchRowOf({ ...row, symbol: null }, "1h", NOW), null);
  assert.equal(launchRowOf({ ...row, lifecycle: "opening_round" } as DiscoveryRow, "1h", NOW), null);
});

test("live board: launches top New, a crossing joins Graduating by progress, a migration tops Graduated", () => {
  const read = { new: [coin(1), coin(2)], graduating: [coin(3, { progress_bps: 6_000 })], graduated: [coin(4, { pool_key: "cetus:0x1", lifecycle: "migrated", curve: null })] };
  const launch = coin(9);
  const board = liveBoard(read, [launch, coin(1)], stats([
    [2, { ...mergeStat(undefined, frame(2)), progressBps: 7_000 }],
    [3, { ...mergeStat(undefined, frame(3)), lifecycle: "migrated", progressBps: 10_000 }],
  ]));
  assert.deepEqual(board.new.map((row) => row.symbol), ["C9", "C1"], "a launch leads; a launch also in the read shows once");
  assert.deepEqual(board.graduating.map((row) => row.symbol), ["C2"]);
  assert.deepEqual(board.graduated.map((row) => row.symbol), ["C3", "C4"]);
  assert.equal(board.graduated[0].lifecycle, "migrated", "a migrated row trades by swap now");
  assert.equal(board.graduated[0].curve?.lifecycle, "migrated");
  assert.equal(liveBoard(read, [], new Map()).new.length, 2);
});

test("the glow: only a visible arrival, never a filtered-out coin or rank churn", () => {
  const shown = { new: [coin(1)], graduating: [coin(2)], graduated: [] };
  const key = (n: number) => statKey(`${ID(n)}::c::C`);
  const visible = visibleArrivals([{ key: key(1), column: "new" }, { key: key(5), column: "new" }, { key: key(2), column: "graduated" }], shown);
  assert.deepEqual([...visible.rows], [key(1)], "coin 5 is filtered out; coin 2 is not in Graduated");
  assert.deepEqual([...visible.lanes], ["new"]);
  assert.equal(visibleArrivals([], shown).rows.size, 0, "a reorder brings no arrival, so nothing glows");
});

test("streamed pools: the rows in view, at most 24, one per pool", () => {
  const lane = (from: number) => Array.from({ length: 20 }, (_, i) => coin(from + i));
  const board = { new: lane(0), graduating: lane(100), graduated: lane(200) };
  const all = new Set([...board.new, ...board.graduating, ...board.graduated].map((row) => statKey(row.coin_type)));
  assert.equal(viewedPools(board, all).length, 24);
  const seen = new Set(board.graduating.slice(5, 9).map((row) => statKey(row.coin_type)));
  assert.deepEqual(viewedPools(board, seen), board.graduating.slice(5, 9).map((row) => row.pool_key).toSorted());
  assert.deepEqual(viewedPools(board, new Set()), []);
  const old = coin(1, { pool_key: undefined });
  assert.deepEqual(viewedPools({ new: [old], graduating: [], graduated: [] }, new Set([statKey(old.coin_type)])), [`blast_curve:${ID(1001)}`], "an older server's row streams from its curve");
});

test("held lane: keeps the order under the pointer with fresh data, and counts what waits", () => {
  const [a, b, c] = [coin(1), coin(2), coin(3)];
  const fresher = coin(2, { symbol: "B2" });
  const held = heldLane([a, b], [c, fresher, a]);
  assert.deepEqual(held.rows.map((row) => row.symbol), ["C1", "B2"]);
  assert.equal(held.queued, 1);
});

test("trail: one point per step, positive caps only, newest 60", () => {
  let trail = extendTrail(undefined, NOW, "1000");
  assert.deepEqual(trail, [[NOW, 1000]]);
  assert.equal(extendTrail(trail, NOW + TRAIL_STEP_MS - 1, "1100"), trail, "under a step: same trail");
  assert.equal(extendTrail(trail, NOW + TRAIL_STEP_MS, null), trail);
  trail = extendTrail(trail, NOW + TRAIL_STEP_MS, "1100");
  assert.equal(trail?.length, 2);
  for (let i = 2; i < 70; i += 1) trail = extendTrail(trail, NOW + i * TRAIL_STEP_MS, String(1000 + i));
  assert.equal(trail?.length, 60);
});

test("stream health follows the socket and the stream's freshness, not one pool", () => {
  assert.equal(streamHealth(["live", "unavailable", "live"]), "live", "one pool the relay cannot serve is no reconnect");
  assert.equal(streamHealth(["live", "stale", "recovering"]), "stale", "the relay is up but its indexer stopped");
  assert.equal(streamHealth(["reconnecting", "reconnecting"]), "down");
  assert.equal(streamHealth(["unavailable", "unavailable"]), "down", "a refused set refuses every pool");
  assert.equal(streamHealth(["connecting", "recovering"]), "live", "joining is not a drop");
  assert.equal(streamHealth([]), "live");
});
