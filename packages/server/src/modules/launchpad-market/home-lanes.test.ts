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
    let frames = 0;
    const send = (bytes: Uint8Array) => {
      frames += 1;
      const text = new TextDecoder().decode(bytes);
      state = applyHomeLaneFrame(state!, homeLaneFrameSchema.parse(JSON.parse(text.slice(text.indexOf("data: ") + 6))));
      assert.ok(state, "no frame breaks the sequence");
    };
    lanes.join("graduating", send);
    const row = () => state!.view!.coins.get(0)!.s;
    return { frames: () => frames, progress: () => row().p, all: () => ({ ...row(), k: 0, t: 0 }), figures: () => [row().m, row().c, row().w["24h"]], close: () => lanes.leave("graduating", send) };
  };
  const open = tab();
  return {
    read, stats, lanes, frames: open.frames, progress: open.progress,
    figures: () => {
      lanes.flush();
      const joined = tab();
      assert.deepEqual(joined.all(), open.all(), "an open tab and one that joins show the same");
      joined.close();
      return open.figures();
    },
  };
}
const market = (cap: string | null, change: string | null) => ({ market_cap_usd: cap, change_24h_bps: change });

const day = (volume: string | null, change: string | null) => ({ volume_usd: volume, change_bps: change, trades: 3 });

const S = 1_000;
const T = 1_000_000 * S;

test("a figure is the newest message's own, else the newest read's, unless the read is priced later", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(T, T - 100 * S, "77", 200, "30");
  one.stats(T + 2 * S, market("90", "400"), day("45", "400"));
  assert.deepEqual(one.figures(), ["90", 400, ["45", 400]]);
  one.read(T + 4 * S, T + S, "78", 210, "31");
  assert.deepEqual(one.figures(), ["90", 400, ["45", 400]], "a read priced before the message");
  one.stats(T + S, market("1", "1"), day("1", "1"));
  assert.deepEqual(one.figures(), ["90", 400, ["45", 400]], "an older message says nothing");
  one.read(T + 20 * S, T + 19 * S, "95", 450, "50");
  assert.deepEqual(one.figures(), ["95", 450, ["50", 450]], "a read priced after it");
  one.read(T + 30 * S, T + 13 * S, "92", 430, "40");
  one.read(T + 31 * S, T + 31 * S, "93", 431, "41");
  assert.deepEqual(one.figures(), ["95", 450, ["50", 450]], "reads priced before that one, or with no price time");
  one.read(T + 40 * S, T + 19 * S, "96", 460, "50");
  assert.deepEqual(one.figures(), ["96", 460, ["50", 460]], "the same price, corrected");
  one.stats(T + 50 * S, market("97", "470"), day("46", "470"));
  assert.deepEqual(one.figures(), ["97", 470, ["46", 470]]);
});

test("while messages keep coming without a figure, it follows the read", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  const minute = (n: number) => T + n * 60 * S;
  // A coin from a presale: no message gives its daily move.
  one.read(minute(0), minute(0) - S, "1000", 4_000, "500");
  one.stats(minute(1), market("990", null), day("510", null));
  assert.deepEqual(one.figures(), ["990", 4_000, ["510", 4_000]]);
  one.read(minute(1) + 5 * S, minute(1) - S, "985", 3_000, "505");
  assert.deepEqual(one.figures(), ["990", 3_000, ["510", 3_000]], "the move is the read's, the rest the stream's");
  // A trade without a price: no day's volume from then on.
  one.stats(minute(2), market("980", null), day(null, null));
  one.stats(minute(3), market("970", null), day(null, null));
  one.read(minute(3) + 5 * S, minute(3) - S, "975", 1_000, "600");
  assert.deepEqual(one.figures(), ["970", 1_000, ["600", 1_000]]);
  one.stats(minute(4), market("940", "-20"), day("800", "-20"));
  assert.deepEqual(one.figures(), ["940", -20, ["800", -20]], "the stream has them again");
});

test("the message that empties the day leaves its volume and move to the read, however old the price", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(T, T - 100 * S, "77", 200, "30");
  one.stats(T + S, market("90", "400"), day("45", "400"));
  one.read(T + 86_000 * S, T - 100 * S, "77", 0, "0");
  one.stats(T + 86_400 * S, market("90", null), day(null, null));
  assert.deepEqual(one.figures(), ["90", 0, ["0", 0]]);
});

test("a figure neither source has any more stays as last known, on an open tab and one that joins", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(T, T - 100 * S, "77", 200, "30");
  one.stats(T + S, market("90", "400"), day("45", "400"));
  one.figures();
  one.read(T + 10 * S, T + 10 * S, null, null, "30");
  one.stats(T + 60 * S, null, day(null, null));
  one.read(T + 70 * S, T + 20 * S, null, null, "31");
  assert.deepEqual(one.figures(), ["90", 400, ["31", 400]]);
});

test("the day's move is one figure: the window's own where it and the market's differ", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(T, T - 100 * S, "77", 200, "30");
  one.stats(T + S, market("90", "5000"), day("45", "-2500"));
  assert.deepEqual(one.figures(), ["90", -2_500, ["45", -2_500]]);
  one.stats(T + 2 * S, market("90", "5000"), day("45", null));
  assert.deepEqual(one.figures(), ["90", 5_000, ["45", 5_000]]);
});

test("a message that changes nothing on the row is not sent", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(T, T - 100 * S, "77", 200, "30");
  one.stats(T + S, market("90", "400"), day("45", "400"));
  one.figures();
  const frames = one.frames();
  one.stats(T + 60 * S, market("90", "400"), day("45", "400"));
  one.figures();
  assert.equal(one.frames(), frames);
});

test("a curve's new stage keeps its figures, and the read's stand under it until a message comes", (t) => {
  const one = oneCoin();
  t.after(() => one.lanes.stop());
  one.read(T, T - 100 * S, "77", 200, "30");
  one.lanes.lifecycle(POOL, "migration_ready", T + S, T + S);
  assert.deepEqual(one.figures(), ["77", 200, ["30", 200]]);
  one.read(T + 10 * S, T - 50 * S, "80", 210, "31");
  assert.deepEqual(one.figures(), ["80", 210, ["31", 210]]);
  assert.equal(one.progress(), 10_000, "the ring stays full over a read that lags");
  one.stats(T + 20 * S, market("85", "300"), day("35", "300"));
  assert.deepEqual(one.figures(), ["85", 300, ["35", 300]]);
});
