import assert from "node:assert/strict";
import test from "node:test";

import { applyHomeLaneFrame, EMPTY_HOME_LANE, homeLaneFrameSchema, homeLaneStatSchema, type HomeLanesSnapshot, type HomeLaneState } from "@blast/core/modules/social/contracts/home-lanes-wire.ts";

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
  // A tab as the website holds it, with its own merge.
  const tab = () => {
    let state: HomeLaneState | null = EMPTY_HOME_LANE;
    const send = (bytes: Uint8Array) => {
      const text = new TextDecoder().decode(bytes);
      state = applyHomeLaneFrame(state!, homeLaneFrameSchema.parse(JSON.parse(text.slice(text.indexOf("data: ") + 6))));
      assert.ok(state, "no frame breaks the sequence");
    };
    lanes.join("graduating", send);
    const row = () => state!.view!.coins.get(0)!.s;
    return { figures: () => [row().m, row().c, row().w["24h"]], close: () => lanes.leave("graduating", send) };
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

const day = (volume: string | null, change: string | null) => ({ volume_usd: volume, change_bps: change, trades: 3 });

test("a message without its figures brings no older one back", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(1_000, 900, "77", 200, "30");
  one.stats(2_000, market("90", "400"), day("45", "400"));
  one.stats(3_000, null);
  assert.deepEqual(one.figures(), ["90", 400, ["45", 400]]);
  one.read(3_500, 1_900, "78", 210, "31");
  assert.deepEqual(one.figures(), ["90", 400, ["45", 400]], "a read priced before the figure was given");
  one.stats(2_500, market("1", "1"), day("1", "1"));
  assert.deepEqual(one.figures(), ["90", 400, ["45", 400]], "an older message says nothing");
  one.read(3_600, 3_600, "79", 220, "32");
  assert.deepEqual(one.figures(), ["90", 400, ["45", 400]], "a read with no price time of its own");
  one.read(4_000, 2_900, "95", 450, "50");
  assert.deepEqual(one.figures(), ["95", 450, ["50", 450]], "a read priced after them, though an empty message came since");
  one.read(4_500, 2_900, null, null, "50");
  assert.deepEqual(one.figures(), ["95", 450, ["50", 450]], "a read that knows nothing takes nothing away");
});

test("while messages keep coming without a figure, it follows each read priced later", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  // A coin from a presale: no message gives its daily move.
  one.read(1_000, 900, "1000", 4_000, "500");
  one.stats(2_000, market("990", null), day("510", null));
  assert.deepEqual(one.figures(), ["990", 4_000, ["510", null]]);
  one.read(2_500, 1_900, "985", 3_000, "505");
  assert.deepEqual(one.figures(), ["990", 3_000, ["510", 3_000]], "the move is the read's, the rest the stream's");
  one.stats(3_000, market("980", null), day("515", null));
  one.read(3_500, 2_900, "970", 2_000, "512");
  assert.deepEqual(one.figures(), ["980", 2_000, ["515", 2_000]]);
  // A trade without a price: no day's volume from then on.
  one.stats(4_000, market("960", null), day(null, null));
  one.read(4_500, 3_900, "965", 1_000, "600");
  assert.deepEqual(one.figures(), ["960", 1_000, ["600", 1_000]]);
  one.stats(5_000, market("950", null), day(null, null));
  one.read(5_500, 4_900, "955", 0, "700");
  assert.deepEqual(one.figures(), ["950", 0, ["700", 0]]);
  one.stats(6_000, market("940", "-20"), day("800", "-20"));
  assert.deepEqual(one.figures(), ["940", -20, ["800", -20]], "the stream has them again");
});
