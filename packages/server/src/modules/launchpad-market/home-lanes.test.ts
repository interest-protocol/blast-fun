import assert from "node:assert/strict";
import test from "node:test";

import { homeLaneStatSchema, type HomeLanesSnapshot } from "@blast/core/modules/social/contracts/home-lanes-wire.ts";

import { droppedBlocksOf, HomeLanes } from "./home-lanes.ts";

const none = { windows: false, health: false, top25: false };
const top10Only = { top10_bps: "4000" };

test("dropped stat blocks: a top25_bps that fails alone counts as top25, never as health", () => {
  const health = { top10_bps: "4000", top25_bps: "555" };
  assert.deepEqual(droppedBlocksOf({ health }, { health: top10Only }), { ...none, top25: true });
  assert.deepEqual(droppedBlocksOf({ health }, { health }), none, "a kept top25_bps is no drop");
});

test("dropped stat blocks: an explicit null or an absent top25_bps is no drop", () => {
  assert.deepEqual(droppedBlocksOf({ health: { top25_bps: null } }, { health: { top25_bps: null } }), none);
  assert.deepEqual(droppedBlocksOf({ health: top10Only }, { health: top10Only }), none);
  assert.deepEqual(droppedBlocksOf({ health: null, windows: null }, { health: null }), none);
});

test("dropped stat blocks: a whole health block counts as health only; windows counts on its own", () => {
  assert.deepEqual(droppedBlocksOf({ health: { top25_bps: "x" } }, {}), { ...none, health: true });
  assert.deepEqual(droppedBlocksOf({ windows: {}, health: { top25_bps: "1" } }, { health: { top25_bps: "1" } }), { ...none, windows: true });
});

const COIN = `0x${"1".repeat(64)}::coin::COIN`;
const POOL = `blast_curve:0x${"2".repeat(64)}`;

/** One coin in Bonding. `figures`: its cap, daily move and day's volume on a tab that is open and on one that joins now. */
function oneCoin() {
  const lanes = new HomeLanes(() => {});
  let revision = 0;
  const read = (at: number, pricedAt: number, m: string | null, c: number | null, volume: string) => {
    const none = { coins: [], order: { "5m": [], "1h": [], "6h": [], "24h": [] } };
    const s = homeLaneStatSchema.parse({ k: 0, t: pricedAt, l: "live", m, c, h: 5, p: 6_000, w: { "24h": [volume, null] } });
    const coin = { i: 0, coin: COIN, sym: "C", name: "C", dec: 9, x: "live", venue: "blast_curve", tr: true, born: 1, pool: POOL, q: 0, cl: "live" as const, s };
    lanes.apply({ kind: "home_lanes", revision: revision += 1, clock_ms: at, lanes: { new: none, graduated: none, graduating: { coins: [coin], order: { "5m": [], "1h": [], "6h": [], "24h": [0] } } } } satisfies HomeLanesSnapshot);
  };
  const stats = (at: number, market: object | null, day?: object) => lanes.stats({
    type: "coin_stats", coin: COIN, pool_key: POOL, checkpoint: at, timestamp_ms: at, cursor: `${at}:0:0:0`, market, holders: 5, progress_bps: 6_000, windows: day ? { "24h": day } : null,
    provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: at, timestamp_ms: at, observed_ms: at, lag_ms: 0 },
  });
  const tab = () => {
    const seen: { m?: unknown; c?: unknown; w?: Record<string, [unknown, unknown]> } = {};
    const send = (bytes: Uint8Array) => {
      const text = new TextDecoder().decode(bytes);
      const frame = JSON.parse(text.slice(text.indexOf("data: ") + 6));
      Object.assign(seen, frame.add?.[0]?.s, frame.stat?.[0]);
    };
    lanes.join("graduating", send);
    return { figures: () => [seen.m, seen.c, seen.w?.["24h"]], close: () => lanes.leave("graduating", send) };
  };
  const open = tab();
  return {
    read, stats, lanes,
    figures: () => {
      lanes.flush();
      const joined = tab();
      assert.deepEqual(joined.figures(), open.figures(), "an open tab and one that joins show the same");
      joined.close();
      return open.figures();
    },
  };
}
const market = (cap: string | null, change: string | null) => ({ market_cap_usd: cap, change_24h_bps: change });

test("a figure the newest message leaves unknown is the newest read's, not the stream's own older one", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(1_000, 900, "1000", 4_000, "500");
  one.stats(2_000, market("990", "4100"), { volume_usd: "510", change_bps: "4100", trades: 3 });
  assert.deepEqual(one.figures(), ["990", 4_100, ["510", 4_100]]);
  one.read(2_500, 2_000, "985", 4_050, "505");
  assert.deepEqual(one.figures(), ["990", 4_100, ["510", 4_100]], "what the stream knows is the stream's");
  one.stats(3_000, market("980", null), { volume_usd: null, change_bps: null, trades: 4 });
  assert.deepEqual(one.figures(), ["980", 4_050, ["505", null]]);
  one.read(3_500, 2_000, "970", 3_000, "620");
  assert.deepEqual(one.figures(), ["980", 3_000, ["620", null]], "and it goes on with each read");
  one.read(4_000, 2_000, "970", null, "620");
  assert.deepEqual(one.figures(), ["980", null, ["620", null]], "nobody knows the move any more");
  one.stats(5_000, null);
  assert.deepEqual(one.figures(), ["970", null, ["620", null]], "a message without its blocks");
  one.stats(4_500, market("1", "1"), { volume_usd: "1", change_bps: "1", trades: 1 });
  assert.deepEqual(one.figures(), ["970", null, ["620", null]], "an older message says nothing");
  one.stats(6_000, market("960", "-20"), { volume_usd: "700", change_bps: "-20", trades: 5 });
  assert.deepEqual(one.figures(), ["960", -20, ["700", -20]]);
  one.read(7_500, 7_000, "950", -30, "710");
  assert.deepEqual(one.figures(), ["950", -30, ["710", -30]], "a read priced later has them all");
});
