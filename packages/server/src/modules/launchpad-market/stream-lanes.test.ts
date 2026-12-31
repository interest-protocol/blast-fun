import assert from "node:assert/strict";
import test from "node:test";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { HOME_LANE_FLUSH_MS, HOME_LANE_MAX_POOLS, type HomeLaneCoin, type HomeLanesSnapshot } from "@blast/core/modules/social/contracts/home-lanes-wire.ts";
import { homeLaneDatedStatSchema, type DatedFigure, type HomeLaneDatedStat } from "@blast/core/modules/social/contracts/home-lanes-dated.ts";
import { MarketStreamRelay, type MarketSubscription, type RelaySocket } from "./stream-relay.ts";
import { HomeLaneFeed, HomeLanes } from "./home-lanes.ts";

const fingerprint = "a".repeat(64);
const hex = (n: number) => n.toString(16).padStart(64, "0");
const poolOf = (n: number) => `blast_curve:0x${hex(n + 100)}`;
const coinOf = (n: number) => `0x${hex(n + 1)}::coin::COIN`;
const provenance = (checkpoint: number) => ({
  network: "mainnet", deployment_fingerprint: fingerprint, checkpoint,
  timestamp_ms: checkpoint * 1_000, observed_ms: checkpoint * 1_000, lag_ms: 0,
});
const envelope = (checkpoint: number, cursor: string) => ({ checkpoint, timestamp_ms: checkpoint * 1_000, cursor, provenance: provenance(checkpoint) });
const stats = (n: number, checkpoint: number, cap: string) => ({
  type: "coin_stats", coin: coinOf(n), pool_key: poolOf(n), ...envelope(checkpoint, `${checkpoint}:0:9:0`),
  market: { market_cap_usd: cap, change_24h_bps: "12" }, holders: 40, progress_bps: 1_200,
});
const laneCoin = (n: number, i: number): HomeLaneCoin => ({
  i, coin: coinOf(n), sym: `C${n}`, name: `Coin ${n}`, dec: 9, x: "live", venue: "blast_curve", tr: true, born: 1_000 + n,
  pool: poolOf(n), q: 0, cl: "live", s: { k: 0, t: 1, l: "live", m: "10.00", c: null, h: 1, p: 100, w: { "1h": ["5.00", null] } },
});
const lane = (ns: readonly number[]) => {
  const ids = ns.map((_, i) => i);
  return { coins: ns.map((n, i) => laneCoin(n, i)), order: { "5m": ids, "1h": ids, "6h": ids, "24h": ids } };
};
const membership = (revision: number, fresh: readonly number[]): HomeLanesSnapshot => ({
  kind: "home_lanes", revision, clock_ms: 5_000, lanes: { new: lane(fresh), graduating: lane([50]), graduated: lane([90, 91]) },
});

class Socket implements RelaySocket {
  sent: Record<string, unknown>[] = [];
  onmessage: RelaySocket["onmessage"] = null;
  onclose: RelaySocket["onclose"] = null;
  onerror: RelaySocket["onerror"] = null;
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() {}
  receive(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(frame) } as Parameters<NonNullable<RelaySocket["onmessage"]>>[0]);
  }
}

function harness() {
  const sockets: Socket[] = [];
  let listener: ((snapshot: HomeLanesSnapshot) => void) | undefined;
  let staleness: ((stale: boolean) => void) | undefined;
  const feed = { subscribe: (fn: typeof listener, onStale: typeof staleness) => { listener = fn; staleness = onStale; } } as unknown as HomeLaneFeed;
  const relay = new MarketStreamRelay(() => {
    sockets.push(new Socket());
    return sockets.at(-1)!;
  }, { network: "mainnet", deployment: fingerprint }, undefined, undefined, feed);
  const join = () => {
    const chunks: Uint8Array[] = [];
    const result = relay.subscribe(new Request("https://frontend.test/api/launchpad/market/stream?activity=true"), {
      send: (chunk) => { chunks.push(chunk); return true; },
      close: () => {},
    });
    assert.ok(!(result instanceof Response));
    const frames = (event: string) => chunks.map((chunk) => new TextDecoder().decode(chunk))
      .filter((text) => text.startsWith(`event: ${event}\n`))
      .map((text) => JSON.parse(text.slice(text.indexOf("data: ") + 6)));
    return { chunks, frames, sub: result as MarketSubscription };
  };
  const hello = (socket: Socket) => {
    socket.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
    socket.receive({ type: "pong", activity_checkpoint: 3 });
  };
  const topics = (socket: Socket, op: string) => socket.sent.filter((each) => each.op === op).flatMap((each) => each.topics as string[]);
  return { relay, sockets, join, hello, topics, publish: (snapshot: HomeLanesSnapshot) => listener!(snapshot), stale: (value: boolean) => staleness!(value) };
}

test("tabs on a lane share one upstream topic per coin and the same encoded frames", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, topics, publish } = harness();
  const a = join();
  const b = join();
  hello(sockets[0]!);
  assert.equal(a.frames("hint")[0]?.home_lanes, true);
  publish(membership(1, [1, 2, 3]));
  a.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new", "graduating", "graduated"] });
  b.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  // Every lane coin's pool, once, for both tabs.
  assert.deepEqual(topics(sockets[0]!, "subscribe").filter((topic) => topic.startsWith("pool:")).toSorted(),
    [1, 2, 3, 50, 90, 91].map((n) => `pool:${poolOf(n)}`).toSorted());
  assert.equal(a.frames("home_lane").length, 3, "each lane whole at once");
  assert.deepEqual(b.frames("home_lane").map((frame) => frame.lane), ["new"]);
  const from = [a.chunks.length, b.chunks.length];
  for (const [checkpoint, cap] of [[20, "11.00"], [21, "12.00"], [22, "13.00"]] as const) sockets[0]!.receive(stats(2, checkpoint, cap));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const sentA = a.chunks.slice(from[0]);
  const sentB = b.chunks.slice(from[1]);
  assert.equal(sentA.length, 1, "one frame per changed lane per flush");
  assert.equal(sentA[0], sentB[0], "encoded once, sent to every tab");
  const delta = a.frames("home_lane").at(-1);
  assert.deepEqual(delta.stat.map((each: { i: number; m: string }) => [each.i, each.m]), [[1, "13.00"]], "latest wins");
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(a.chunks.length, from[0]! + 1, "nothing changed, nothing sent");
  a.sub.stop();
  b.sub.stop();
});

test("a lane that takes a topic a coin page already holds gets that topic's latest numbers", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  const page = join();
  const tab = join();
  hello(sockets[0]!);
  page.sub.set({ pools: [poolOf(2)], priceCoins: [], presale: null });
  sockets[0]!.receive(stats(2, 20, "77.00"));
  publish(membership(1, [1, 2]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const caps = tab.frames("home_lane").flatMap((frame) => [...(frame.add ?? []).map((coin: HomeLaneCoin) => ({ i: coin.i, m: coin.s.m })), ...(frame.stat ?? [])])
    .filter((each: { i: number }) => each.i === 1).map((each: { m: string | null }) => each.m);
  assert.equal(caps.at(-1), "77.00");
  page.sub.stop();
  tab.sub.stop();
});

test("the last tab leaving the lanes releases their pools upstream", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, topics, publish } = harness();
  const keep = join();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const pool = `pool:${poolOf(1)}`;
  assert.ok(topics(sockets[0]!, "subscribe").includes(pool));
  tab.sub.set({ pools: [], priceCoins: [], presale: null });
  assert.ok(topics(sockets[0]!, "unsubscribe").includes(pool));
  keep.sub.stop();
});

test("membership keeps ids, drops gone coins and keeps a launch the read predates", () => {
  const pools: (readonly string[])[] = [];
  const lanes = new HomeLanes((each) => pools.push(each));
  const sent: string[] = [];
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  lanes.apply(membership(1, [1, 2]));
  lanes.flush();
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  assert.deepEqual(body(sent.at(-1)!).part, [0, 1]);
  const launchId = `0x${hex(777)}`;
  lanes.launches([{
    launchId, coinType: coinOf(7), quoteType: "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI",
    lifecycle: "live", name: "Seven", symbol: "SVN", iconUrl: null, createdAtMs: 9_000, graduatedAtMs: null, quoteRemaining: "1", quoteDecimals: 9,
    progressBps: 10, partner: null,
  }], 9_000);
  lanes.flush();
  const added = body(sent.at(-1)!);
  assert.equal(added.add[0].sym, "SVN");
  assert.deepEqual(added.order["1h"], [1, 0, 2]);
  assert.ok(pools.at(-1)!.includes(`blast_curve:${launchId}`));
  // The next read (older than the launch) lacks it and coin 1: the launch stays, coin 1 goes.
  lanes.apply(membership(2, [2]));
  lanes.flush();
  const next = body(sent.at(-1)!);
  assert.deepEqual(next.drop, [0]);
  assert.deepEqual(next.order["1h"], [1, 2]);
  lanes.stop();
});

test("launches while the read is late keep New at 20 coins and drop the rest", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  lanes.apply(membership(1, [1, 2]));
  lanes.flush();
  const launch = (n: number) => ({
    launchId: `0x${hex(5_000 + n)}`, coinType: coinOf(5_000 + n), quoteType: "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI",
    lifecycle: "live" as const, name: `L${n}`, symbol: `L${n}`, iconUrl: null, createdAtMs: 10_000 + n, graduatedAtMs: null, quoteRemaining: "1", quoteDecimals: 9,
    progressBps: 10, partner: null,
  });
  for (let n = 0; n < 60; n++) lanes.launches([launch(n)], 10_000 + n);
  lanes.flush();
  const joined: string[] = [];
  lanes.join("new", (bytes) => joined.push(new TextDecoder().decode(bytes)));
  const snapshot = JSON.parse(joined[0]!.slice(joined[0]!.indexOf("data: ") + 6));
  assert.deepEqual(snapshot.part, [0, 1], "one frame for a joiner");
  // The fuller indexed rows stay above the 18 newest launches.
  assert.equal(snapshot.add.length, 20);
  assert.deepEqual(snapshot.order["1h"].slice(0, 3), [1, 0, 61]);
  assert.equal(snapshot.order["1h"].length, 20);
  lanes.stop();
});

test("a newer publisher price gives connected and joining tabs the same daily move", (t) => {
  const lanes = new HomeLanes(() => {});
  t.after(() => lanes.stop());
  const sent: string[] = [];
  const receive = (bytes: Uint8Array) => { sent.push(new TextDecoder().decode(bytes)); };
  const last = () => JSON.parse(sent.at(-1)!.split("data: ")[1]!);
  lanes.join("new", receive);
  lanes.apply(membership(1, [1]));
  lanes.flush();
  lanes.stats({ ...stats(1, 1, "100.00"), market: { market_cap_usd: "100.00", change_24h_bps: "-2377" },
    windows: { "24h": { volume_usd: "320.87", change_bps: "-2377" }, "1h": { volume_usd: "10.00", change_bps: "50" } } });
  lanes.flush();
  assert.equal(last().stat[0].w["24h"][1], -2377);
  for (const [revision, move] of [[2, -526], [3, 0]] as const) {
    const next = membership(revision, [1]);
    const read = next.lanes.new.coins[0]!;
    next.lanes.new.coins[0] = { ...read, s: { ...read.s, t: revision * 1_000, c: move, w: { "24h": ["64.61", null] } } };
    lanes.apply(next);
    lanes.flush();
    const update = last().stat[0];
    assert.deepEqual(update.w["24h"], ["64.61", move]);
    assert.equal(update.c, move);
    assert.equal(update.w["1h"][1], 50, "a day comparison cannot replace an hourly one");
    const joined = (bytes: Uint8Array) => receive(bytes);
    lanes.join("new", joined);
    const { i, ...numbers } = update;
    assert.equal(last().add[0].i, i);
    assert.deepEqual(last().add[0].s, numbers);
    lanes.leave("new", joined);
  }
});

/** The lane with one coin, a tab that asked for each figure's time and one that did not. */
function watchedCoin(t: test.TestContext) {
  const lanes = new HomeLanes(() => {});
  t.after(() => lanes.stop());
  /** What a tab holds: a dated stat is whole and replaces the last. */
  const tab = () => {
    let held: HomeLaneDatedStat | undefined;
    lanes.join("new", (bytes) => {
      const frame = JSON.parse(new TextDecoder().decode(bytes).split("data: ")[1]!);
      const stat = frame.stat?.[0] ?? frame.add?.[0]?.s;
      if (stat) held = homeLaneDatedStatSchema.strip().parse(stat);
    }, "dated");
    return () => held!;
  };
  const read = (revision: number, over: Partial<HomeLaneCoin["s"]>) => {
    const next = membership(revision, [1]);
    next.lanes.new.coins[0] = { ...next.lanes.new.coins[0]!, s: { ...next.lanes.new.coins[0]!.s, ...over } };
    lanes.apply(next);
    lanes.flush();
  };
  read(1, {});
  const connected = tab();
  const plain: Record<string, unknown>[] = [];
  lanes.join("new", (bytes) => { plain.push(JSON.parse(new TextDecoder().decode(bytes).split("data: ")[1]!)); });
  const seen = () => {
    const now = connected();
    const [open, joined] = [now, tab()()].map(({ m, c, h, p, l, w }) => ({ m, c, h, p, l, w }));
    assert.deepEqual(joined, open, "a tab that joins now sees what an open one does");
    return now;
  };
  return {
    lanes, read, seen, plain,
    frame: (checkpoint: number, timestamp_ms: number, over: object) => {
      lanes.stats({ ...stats(1, checkpoint, "42.00"), timestamp_ms, ...over });
      lanes.flush();
    },
    lifecycle: (checkpoint: number, atMs: number) => { lanes.lifecycle(poolOf(1), "live", checkpoint, atMs); lanes.flush(); },
    /** When each figure was observed, as the tab is told. */
    times: (...figures: DatedFigure[]) => { const { at, t: all } = seen(); return figures.map((figure) => at[figure] ?? all); },
  };
}
const dayWindow = (volume: string | null, move: string | null, more = {}) => ({ windows: { "24h": { trades: 3, volume_usd: volume, change_bps: move, ...more } } });
const unknown = { ...dayWindow(null, null), market: { market_cap_usd: null, change_24h_bps: null }, lifecycle: "live" };

test("a figure the stream no longer knows leaves open and joining tabs, and an older read does not bring it back", (t) => {
  const { read, frame, seen, times } = watchedCoin(t);
  frame(10, 10_000, dayWindow("30.00", "2000"));
  assert.deepEqual([seen().w["24h"], seen().c, seen().m], [["30.00", 2_000], 2_000, "42.00"], "the day window's own move, not the market's 12");
  frame(11, 11_000, { ...unknown, market: { market_cap_usd: null, change_24h_bps: "12" } });
  assert.deepEqual([seen().w["24h"], seen().c, seen().m, ...times("m", "c", "24h")], [[null, null], null, null, 11_000, 11_000, 11_000]);
  read(2, { t: 2, m: "40.00", c: 700, h: 41, w: { "24h": ["64.61", null] } });
  assert.deepEqual([seen().w["24h"], seen().c, seen().m], [[null, null], null, null]);
  read(3, { t: 12_000, m: "44.00", c: 800, w: { "24h": ["65.00", null] } });
  assert.deepEqual([seen().w["24h"], seen().c, seen().m], [[null, 800], 800, "44.00"], "a read priced later knows the price again, and can't vouch for the total");
  frame(12, 13_000, dayWindow("66.00", "900", { unpriced: 0 }));
  assert.deepEqual(seen().w["24h"], ["66.00", 900]);
});

test("a tab that did not ask is never told of a time or a clear", (t) => {
  const { read, frame, seen, plain } = watchedCoin(t);
  frame(10, 10_000, dayWindow("30.00", "2000"));
  frame(11, 11_000, unknown);
  read(2, { t: 2, m: "40.00" });
  assert.equal(seen().m, null);
  const stat = plain.at(-1)!.stat as HomeLaneCoin["s"][];
  assert.deepEqual([stat[0]!.m, stat[0]!.w["24h"]], ["42.00", ["30.00", 2_000]], "it keeps the last ones, as today");
  assert.equal(JSON.stringify(plain).includes('"at"'), false);
});

test("each window has its own time: news of one leaves the others' alone", (t) => {
  const { frame, seen, times } = watchedCoin(t);
  frame(10, 100, { windows: { "24h": { trades: 3, volume_usd: "30.00", change_bps: "20" }, "5m": { trades: 1, volume_usd: "2.00", change_bps: null } } });
  frame(11, 105, { market: undefined, windows: { "5m": { trades: 2, volume_usd: "3.00", change_bps: null } } });
  assert.deepEqual([seen().w["24h"]?.[0], seen().w["5m"]?.[0], ...times("24h", "5m", "m")], ["30.00", "3.00", 100, 105, 100]);
});

test("the cap and the move each keep their own time, so neither passes for new nor holds the other back", (t) => {
  const { read, frame, lifecycle, seen, times } = watchedCoin(t);
  // The board's cap is of 100, the stream's $90 of 105, its move alone of 110: a page holding the $90 keeps it.
  read(2, { t: 100, m: "77.00", c: 300 });
  frame(9, 105, { market: { market_cap_usd: "90.00" } });
  assert.deepEqual([seen().m, seen().c, ...times("m", "c")], ["90.00", 300, 105, 100]);
  frame(10, 110, { market: undefined, ...dayWindow("30.00", "-2500") });
  assert.deepEqual([seen().m, seen().c, ...times("m", "c")], ["90.00", -2_500, 105, 110]);
  // Holders alone say nothing of the price, a stage neither.
  frame(12, 130, { market: undefined, holders: 5, progress_bps: null });
  lifecycle(13, 140);
  assert.deepEqual([seen().h, ...times("m", "c", "24h")], [5, 105, 110, 110]);
  read(3, { t: 107, m: "80.00", c: 1 });
  assert.deepEqual([seen().m, seen().c, ...times("m", "c")], ["80.00", -2_500, 107, 110], "a read from between them takes the cap alone");
});

test("a value and a clear of the same moment: the stream's word stands, and a later one of either replaces it", (t) => {
  const { read, frame, seen, times } = watchedCoin(t);
  frame(10, 100, {});
  read(2, { t: 130, m: "77.00" });
  frame(11, 129, unknown);
  assert.equal(seen().m, "77.00", "a clear from before the board's price");
  frame(12, 130, unknown);
  assert.equal(seen().m, null);
  read(3, { t: 131, m: "77.00" });
  assert.deepEqual([seen().m, ...times("m")], ["77.00", 131], "the same amount, seen again later");
  frame(13, 140, { market: { market_cap_usd: "77.00" } });
  assert.deepEqual([seen().m, ...times("m")], ["77.00", 140], "and an open tab hears the new time of an unchanged one");
});

test("a coin the stream keeps no market figures for keeps the read's", (t) => {
  const { read, frame, seen, times } = watchedCoin(t);
  const none = { market: { market_cap_usd: null, change_24h_bps: null }, windows: undefined, lifecycle: null };
  read(2, { t: 2, m: "77.00", c: 300 });
  frame(10, 10_000, none);
  assert.deepEqual([seen().m, seen().c, ...times("m", "c")], ["77.00", 300, 2, 2]);
  frame(11, 11_000, { ...none, market: { market_cap_usd: "80.00", change_24h_bps: null } });
  frame(12, 12_000, none);
  assert.deepEqual([seen().m, seen().c], [null, 300], "once the stream had one, its null is news");
});

test("dollars with an unpriced trade among them are no total", (t) => {
  const { frame, seen } = watchedCoin(t);
  frame(10, 10_000, dayWindow("30.00", "2000"));
  frame(11, 11_000, dayWindow("5.00", "2000", { unpriced: 1 }));
  assert.deepEqual(seen().w["24h"], [null, 2_000]);
  // An older server's dollars don't say whether they are whole, so they never fill in a total called unknown.
  frame(12, 12_000, dayWindow("5.00", "100"));
  assert.deepEqual(seen().w["24h"], [null, 100]);
  frame(13, 13_000, dayWindow(null, "0", { trades: 0, unpriced: 0 }));
  assert.deepEqual(seen().w["24h"], ["0", 0], "no trades is a confirmed zero");
});

test("a tab that changes kind takes its lanes whole again, and leaves both", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  const tab = join();
  hello(sockets[0]!);
  assert.equal(tab.frames("hint")[0]?.home_lane_times, true);
  publish(membership(1, [1]));
  const set = (homeLaneTimes?: true) => tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"], ...(homeLaneTimes && { homeLaneTimes }) });
  set();
  set(true);
  set(true);
  assert.deepEqual(tab.frames("home_lane").map(({ part, add }) => [part, "at" in add[0].s]), [[[0, 1], false], [[0, 1], true]]);
  sockets[0]!.receive(stats(1, 20, "11.00"));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(tab.frames("home_lane").length, 3, "one frame, of the kind it asked for");
  tab.sub.stop();
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(tab.frames("home_lane").length, 3);
});

test("a displaced New coin can retake first place before the next read", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  const order = () => JSON.parse(sent.at(-1)!.split("data: ")[1]!).order["1h"];
  lanes.apply(membership(1, Array.from({ length: 20 }, (_, i) => i + 1)));
  lanes.flush();
  lanes.launches([{
    launchId: `0x${hex(777)}`, coinType: coinOf(777), quoteType: `0x${hex(2)}::sui::SUI`,
    lifecycle: "live", name: "Launch", symbol: "L", iconUrl: null, createdAtMs: 9_000, graduatedAtMs: null, quoteRemaining: "1", quoteDecimals: 9,
    progressBps: 300, partner: null,
  }], 9_000);
  lanes.flush();
  assert.equal(order().length, 20);
  assert.ok(!order().includes(0));
  assert.ok(lanes.pools().includes(poolOf(1)), "the displaced row still receives trades");
  lanes.stats({ ...stats(1, 30, "50.00"), progress_bps: 4_800 });
  lanes.flush();
  assert.equal(order()[0], 0);
  assert.equal(order().length, 20);
  lanes.stop();
});

test("a paid coin in no order gets live numbers in every lane, and no place of its own", () => {
  const lanes = new HomeLanes(() => {});
  const withPaid = (ns: readonly number[], paid: number) => ({ ...lane(ns), coins: [...lane(ns).coins, laneCoin(paid, ns.length)] });
  lanes.apply({ ...membership(1, [1]), lanes: { new: withPaid([1], 2), graduating: withPaid([50], 51), graduated: withPaid([90], 91) } });
  assert.deepEqual(lanes.pools(), [1, 50, 90, 2, 51, 91].map(poolOf));
});

test("a paid coin in no order never holds back a launch older than it", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  const read = membership(1, [1]);
  read.lanes.new.coins.push({ ...laneCoin(2, 1), born: 9_000 });
  lanes.apply(read);
  lanes.launches([{
    launchId: `0x${hex(777)}`, coinType: coinOf(777), quoteType: `0x${hex(2)}::sui::SUI`,
    lifecycle: "live", name: "Launch", symbol: "L", iconUrl: null, createdAtMs: 8_000, graduatedAtMs: null, quoteRemaining: "1", quoteDecimals: 9,
    progressBps: 4_800, partner: null,
  }], 9_000);
  lanes.flush();
  const { add, order } = JSON.parse(sent.at(-1)!.split("data: ")[1]!);
  assert.equal(add.find(({ i }: { i: number }) => i === order["24h"][0]).coin, coinOf(777));
  lanes.stop();
});

test("a presale nobody has backed yet stays first in New when a launch joins a full lane, until it misses its target", () => {
  const newIds = (endMs: number) => {
    const lanes = new HomeLanes(() => {});
    const sent: string[] = [];
    lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
    const read = membership(1, Array.from({ length: 20 }, (_, i) => i + 1));
    const last = read.lanes.new.coins[19]!;
    read.lanes.new.coins[19] = { ...last, pool: null, x: "open", cl: null, r: ["0", "100", 0, 1, endMs], s: { ...last.s, l: null, p: 0 } };
    lanes.apply(read);
    lanes.launches([{
      launchId: `0x${hex(777)}`, coinType: coinOf(777), quoteType: `0x${hex(2)}::sui::SUI`,
      lifecycle: "live", name: "Launch", symbol: "L", iconUrl: null, createdAtMs: 9_000, graduatedAtMs: null, quoteRemaining: "1", quoteDecimals: 9,
      progressBps: 300, partner: null,
    }], 9_000);
    lanes.flush();
    lanes.stop();
    return JSON.parse(sent.at(-1)!.split("data: ")[1]!).order["1h"] as number[];
  };
  const raising = newIds(Date.now() + 60_000);
  assert.deepEqual([raising.length, raising[0], raising[1]], [20, 19, 20]);
  const missed = newIds(1);
  assert.deepEqual([missed.length, missed.includes(19)], [20, false]);
});

test("a launch joins a full New however empty it is, and leaves its seat only to newer launches", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  lanes.apply(membership(1, Array.from({ length: 20 }, (_, i) => i + 1)));
  const launch = (n: number, atMs: number) => lanes.launches([{
    launchId: `0x${hex(n)}`, coinType: coinOf(n), quoteType: `0x${hex(2)}::sui::SUI`,
    lifecycle: "live", name: `Launch ${n}`, symbol: "L", iconUrl: null, createdAtMs: atMs, graduatedAtMs: null, quoteRemaining: "1", quoteDecimals: 9,
    progressBps: 0, partner: null,
  }], atMs);
  const shown = () => {
    lanes.flush();
    return (JSON.parse(sent.at(-1)!.split("data: ")[1]!).order["1h"] as number[]).filter((id) => id >= 20);
  };
  launch(700, 9_000);
  assert.deepEqual(shown(), [20]);
  for (let n = 1; n <= 5; n++) launch(700 + n, 9_000 + n);
  assert.deepEqual(shown(), [25, 24, 23, 22, 21]);
  lanes.stop();
});

test("New re-ranks by live progress and restores launch order on a tie", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const send = (bytes: Uint8Array) => void sent.push(new TextDecoder().decode(bytes));
  lanes.join("new", send);
  const order = () => JSON.parse(sent.at(-1)!.split("data: ")[1]!).order["1h"];
  lanes.apply(membership(1, [1, 2]));
  lanes.flush();
  assert.deepEqual(order(), [1, 0]);
  lanes.stats({ ...stats(1, 30, "50.00"), progress_bps: 4_800 });
  lanes.flush();
  assert.deepEqual(order(), [0, 1]);
  lanes.stats({ ...stats(1, 31, "51.00"), progress_bps: 100 });
  lanes.flush();
  assert.deepEqual(order(), [1, 0]);
  // A trade while nobody watched New: the next tab starts with it in place.
  lanes.leave("new", send);
  lanes.stats({ ...stats(1, 32, "52.00"), progress_bps: 4_800 });
  lanes.join("new", send);
  assert.deepEqual(order(), [0, 1]);
  lanes.stop();
});

test("a streamed trade re-ranks Bonding by progress at the next flush", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  lanes.join("graduating", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  const snapshot = membership(1, [1]);
  // The read ranks 50 (2 %) above 51 (1 %).
  const coins = [50, 51].map((n, i) => ({ ...laneCoin(n, i), s: { ...laneCoin(n, i).s, p: 200 - 100 * i } }));
  lanes.apply({ ...snapshot, lanes: { ...snapshot.lanes, graduating: { coins, order: { "5m": [], "1h": [0, 1], "6h": [], "24h": [] } } } });
  lanes.flush();
  const before = body(sent.at(-1)!).order["1h"];
  lanes.stats({ ...stats(51, 30, "50.00"), progress_bps: 4_000 });
  lanes.flush();
  const after = body(sent.at(-1)!);
  lanes.stop();
  assert.deepEqual(after.order["1h"], [...before].reverse(), "51 passes 50 at once, not at the next read");
  assert.deepEqual(after.order["5m"], [], "a window the read left empty stays empty");
});

test("a launch before New loads, a launch at the same time and a newer read all reach New", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  const launch = (n: number, createdAtMs: number) => ({
    launchId: `0x${hex(8_000 + n)}`, coinType: coinOf(8_000 + n), quoteType: "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI",
    lifecycle: "live" as const, name: `T${n}`, symbol: `T${n}`, iconUrl: null, createdAtMs, graduatedAtMs: null, quoteRemaining: "1", quoteDecimals: 9,
    progressBps: 10, partner: null,
  });
  // The discovery page lands before the first membership: New replays it once it loads.
  lanes.launches([launch(1, 20_000)], 20_000);
  lanes.apply(membership(1, [1, 2]));
  lanes.flush();
  assert.ok(body(sent.at(-1)!).add.some((coin: HomeLaneCoin) => coin.sym === "T1"));
  // A second launch in the same millisecond still joins; the first is not added twice.
  lanes.launches([launch(1, 20_000), launch(2, 20_000)], 20_001);
  lanes.flush();
  assert.deepEqual(body(sent.at(-1)!).add.map((coin: HomeLaneCoin) => coin.sym), ["T2"]);
  // Coin 1 streams a cap at t=1s; a read priced later (its pool no longer streams) replaces it.
  lanes.stats(stats(1, 1, "100.00"));
  lanes.flush();
  const later = membership(2, [1, 2]);
  const read = later.lanes.new.coins[0]!;
  later.lanes.new.coins[0] = { ...read, s: { ...read.s, t: 4_000, m: "120.00" } };
  lanes.apply(later);
  lanes.flush();
  const stat = body(sent.at(-1)!).stat.find((each: { m: string }) => each.m === "120.00");
  assert.ok(stat, "the newer read's cap is sent");
  assert.equal(stat.k, 1, "under the streamed checkpoint, so a tab's merge takes it");
  // A read with no price time (its `t` is the clock) never steps a streamed coin back.
  lanes.stats(stats(1, 9, "130.00"));
  lanes.flush();
  const unpriced = membership(3, [1, 2]);
  const bare = unpriced.lanes.new.coins[0]!;
  unpriced.lanes.new.coins[0] = { ...bare, s: { ...bare.s, t: unpriced.clock_ms + 50_000, m: "1.00", p: 5 } };
  lanes.apply({ ...unpriced, clock_ms: unpriced.clock_ms + 50_000 });
  lanes.flush();
  assert.ok(!sent.at(-1)!.includes("\"m\":\"1.00\""), "the clock-timed read does not replace the streamed cap");
  assert.ok(!sent.at(-1)!.includes("\"p\":5,"), "nor steps progress back");
  lanes.stop();
});

let reads = 0;
/** Until the feed has read Redis twice more, so one whole poll saw the value set before. */
const settle = async () => {
  const target = reads + 2;
  while (reads < target) await new Promise((resolve) => setTimeout(resolve, 1));
};

test("the feed takes a newer clock after the revision starts over", async () => {
  let value = JSON.stringify(membership(9, [1]));
  const redis = { execute: async () => { reads++; return value; } } as unknown as ConstructorParameters<typeof HomeLaneFeed>[0];
  const feed = new HomeLaneFeed(redis, "test", 5);
  const seen: number[] = [];
  feed.subscribe((snapshot) => seen.push(snapshot.revision));
  await settle();
  value = JSON.stringify({ ...membership(2, [2]), clock_ms: 4_000 });
  await settle();
  value = JSON.stringify({ ...membership(1, [3]), clock_ms: 6_000 });
  await settle();
  feed.stop();
  assert.deepEqual(seen, [9, 1], "an older clock with a lower revision is ignored; a newer clock is taken");
});

test("a process that starts with no lanes key is stale at once, and fresh once the key appears", async () => {
  let value: string | null = null;
  const redis = { execute: async () => { reads++; return value; } } as unknown as ConstructorParameters<typeof HomeLaneFeed>[0];
  const feed = new HomeLaneFeed(redis, "test", 5);
  const seen: boolean[] = [];
  feed.subscribe(() => {}, (stale) => seen.push(stale));
  await settle();
  value = JSON.stringify(membership(1, [1]));
  await settle();
  feed.stop();
  assert.deepEqual(seen, [true, false], "stale with no key, fresh once it is written");
});

test("Redis down or an unreadable key at start goes stale only after the freshness window", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let reply: () => unknown = () => {
    throw new Error("redis down");
  };
  const redis = { execute: async () => reply() } as unknown as ConstructorParameters<typeof HomeLaneFeed>[0];
  const feed = new HomeLaneFeed(redis, "test", 1_000);
  const seen: boolean[] = [];
  feed.subscribe(() => {}, (stale) => seen.push(stale));
  const poll = async (ms: number) => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    t.mock.timers.tick(ms);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  for (let s = 0; s < 59; s++) await poll(1_000);
  assert.deepEqual(seen, [], "a Redis error inside the window is a blip");
  reply = () => "{not json";
  for (let s = 0; s < 3; s++) await poll(1_000);
  assert.deepEqual(seen, [true], "an unreadable key past the window is stale");
  reply = () => JSON.stringify(membership(1, [1]));
  await poll(1_000);
  feed.stop();
  assert.deepEqual(seen, [true, false], "fresh once a readable key appears");
});

test("a lapsed lanes key makes the feed stale; lane tabs hear it, scoped to the lanes, and hear it end", async (t) => {
  let value: string | null = JSON.stringify(membership(1, [1]));
  const redis = { execute: async () => { reads++; return value; } } as unknown as ConstructorParameters<typeof HomeLaneFeed>[0];
  const feed = new HomeLaneFeed(redis, "test", 5);
  const seen: boolean[] = [];
  feed.subscribe(() => {}, (stale) => seen.push(stale));
  await settle();
  value = null;
  await settle();
  value = JSON.stringify(membership(2, [1]));
  await settle();
  feed.stop();
  assert.deepEqual(seen, [true, false], "stale while the key is gone, fresh once it is back");

  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, stale } = harness();
  const lane = join();
  const other = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  lane.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  stale(true);
  stale(false);
  const lanesStatus = (tab: ReturnType<typeof join>) => tab.frames("status").filter((each) => each.home_lanes === true).map((each) => each.state);
  assert.deepEqual(lanesStatus(lane), ["fresh", "stale", "fresh"]);
  assert.deepEqual(lanesStatus(other), [], "a tab off the lanes hears nothing");
  stale(true);
  const late = join();
  late.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["graduated"] });
  assert.deepEqual(lanesStatus(late), ["stale"], "a tab joining stale lanes hears it at once");
  for (const tab of [lane, other, late]) tab.sub.stop();
});

test("on a full table a higher-ranked lane pool takes the slot of a lower-ranked lane-only one", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, topics } = harness();
  const tabs = Array.from({ length: 8 }, () => join());
  const viewer = join();
  hello(sockets[0]!);
  const pools = (from: number, count: number) => Array.from({ length: count }, (_, i) => poolOf(1_000 + from + i));
  tabs.forEach((tab, n) => tab.sub.set({ pools: pools(n * 24, n === 7 ? 23 : 24), priceCoins: [], presale: null }));
  const empty = { coins: [], order: { "5m": [], "1h": [], "6h": [], "24h": [] } };
  const only = (revision: number, ns: readonly number[]): HomeLanesSnapshot => ({ ...membership(revision, ns), lanes: { new: lane(ns), graduating: empty, graduated: empty } });
  publish(only(1, [1]));
  viewer.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  assert.ok(topics(sockets[0]!, "subscribe").includes(`pool:${poolOf(1)}`), "the last slot");
  publish(only(2, [2, 1]));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.ok(topics(sockets[0]!, "subscribe").includes(`pool:${poolOf(2)}`), "the better rank takes the slot");
  assert.ok(topics(sockets[0]!, "unsubscribe").includes(`pool:${poolOf(1)}`));
  for (const tab of [...tabs, viewer]) tab.sub.stop();
});

test("a socket swapping pools on a full table keeps the topics within budget; lanes take only what is left", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  const tabs = Array.from({ length: 8 }, () => join());
  const lane = join();
  hello(sockets[0]!);
  const held = () => {
    const topics = new Set<string>();
    for (const sent of sockets[0]!.sent) for (const topic of (sent.topics as string[] | undefined) ?? []) {
      if (!topic.startsWith("pool:")) continue;
      if (sent.op === "subscribe") topics.add(topic);
      if (sent.op === "unsubscribe") topics.delete(topic);
    }
    return topics;
  };
  const pools = (from: number) => Array.from({ length: 24 }, (_, i) => poolOf(1_000 + from + i));
  tabs.forEach((tab, n) => tab.sub.set({ pools: pools(n * 24), priceCoins: [], presale: null }));
  assert.equal(held().size, 192, "the table is full");
  publish(membership(1, Array.from({ length: 20 }, (_, n) => n + 1)));
  lane.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  assert.equal(held().size, 192, "the lanes wait for room");
  // The socket's own pools leave, and its new ones take their place before any lane pool.
  tabs[0]!.sub.set({ pools: pools(500), priceCoins: [], presale: null });
  assert.equal(held().size, 192);
  for (const pool of pools(500)) assert.ok(held().has(`pool:${pool}`));
  // A socket that leaves frees room for the lanes, still within budget.
  tabs[1]!.sub.stop();
  assert.equal(held().size, 168 + 23, "the lanes' 23 pools fit in the freed 24");
  assert.ok(held().has(`pool:${poolOf(1)}`), "a lane pool took a freed topic");
  for (const tab of [lane, ...tabs]) tab.sub.stop();
});

test("a reader with room for fewer topics costs the lanes their pools before any coin page", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, topics, publish } = harness();
  const lanes = join();
  const limit = (socket: Socket, max_topics?: number) => {
    socket.receive({ type: "hello", protocol: 1, provenance: provenance(1), max_topics });
    socket.receive({ type: "pong", activity_checkpoint: 3 });
  };
  limit(sockets[0]!, 300);
  publish(membership(1, Array.from({ length: 20 }, (_, n) => n)));
  lanes.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const pools = Array.from({ length: 192 }, (_, n) => poolOf(5_000 + n));
  const pages = Array.from({ length: 8 }, (_, n) => {
    const tab = join();
    tab.sub.set({ pools: pools.slice(24 * n, 24 * n + 24), priceCoins: [], presale: null });
    return tab;
  });
  sockets[0]!.onclose!({} as Parameters<NonNullable<RelaySocket["onclose"]>>[0]);
  t.mock.timers.tick(400);
  limit(sockets[1]!);
  assert.deepEqual(topics(sockets[1]!, "subscribe").filter((topic) => topic.startsWith("pool:")), pools.map((pool) => `pool:${pool}`));
  assert.equal(pages.some((page) => page.frames("resync").length), false);
  for (const tab of [lanes, ...pages]) tab.sub.stop();
});

test("a reader with room for one pool costs only the newest page that holds another, and the lanes their share of it", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, topics, publish } = harness();
  const limit = (socket: Socket, max_topics: number) => {
    socket.receive({ type: "hello", protocol: 1, provenance: provenance(1), max_topics });
    socket.receive({ type: "pong", activity_checkpoint: 3 });
  };
  const lanes = join();
  limit(sockets[0]!, 300);
  publish(membership(1, [0, 1]));
  lanes.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const shared = join();
  shared.sub.set({ pools: [poolOf(0)], priceCoins: [], presale: null });
  const newest = join();
  newest.sub.set({ pools: [poolOf(1)], priceCoins: [], presale: null });
  const quiet = join();
  sockets[0]!.onclose!({} as Parameters<NonNullable<RelaySocket["onclose"]>>[0]);
  t.mock.timers.tick(400);
  limit(sockets[1]!, 9);
  assert.deepEqual([newest, shared, quiet, lanes].map((tab) => tab.frames("resync").length), [1, 0, 0, 0]);
  assert.deepEqual(topics(sockets[1]!, "subscribe").filter((topic) => topic.startsWith("pool:")), [`pool:${poolOf(0)}`]);
  for (const tab of [lanes, shared, quiet]) tab.sub.stop();
});

test("lanes that want every pool take at most 96 of the 192 topics; coin pages keep the other 96", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  assert.equal(MARKET_STREAM_BUDGET.maxTopics, 192);
  assert.equal(HOME_LANE_MAX_POOLS, 96);
  const lanes = join();
  hello(sockets[0]!);
  const held = () => {
    const topics = new Set<string>();
    for (const sent of sockets[0]!.sent) for (const topic of (sent.topics as string[] | undefined) ?? []) {
      if (!topic.startsWith("pool:")) continue;
      if (sent.op === "subscribe") topics.add(topic);
      if (sent.op === "unsubscribe") topics.delete(topic);
    }
    return topics;
  };
  // Each window ranks a different 20 of a lane's 80 coins: 240 pools wanted in all.
  const many = (from: number) => {
    const ns = Array.from({ length: 80 }, (_, n) => from + n);
    const top = (window: number) => Array.from({ length: 20 }, (_, i) => window * 20 + i);
    return { coins: ns.map((n, i) => laneCoin(n, i)), order: { "5m": top(0), "1h": top(1), "6h": top(2), "24h": top(3) } };
  };
  publish({ kind: "home_lanes", revision: 1, clock_ms: 5_000, lanes: { new: many(1), graduating: many(1_001), graduated: many(2_001) } });
  lanes.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new", "graduating", "graduated"] });
  assert.equal(held().size, HOME_LANE_MAX_POOLS, "the lanes stop at their cap");
  // Four coin-page tabs at the per-socket ceiling (24 pools each) all fit beside them.
  const pages = Array.from({ length: 4 }, (_, n) => {
    const tab = join();
    tab.sub.set({ pools: Array.from({ length: 24 }, (_, i) => poolOf(5_000 + n * 24 + i)), priceCoins: [], presale: null });
    return tab;
  });
  assert.equal(held().size, MARKET_STREAM_BUDGET.maxTopics, "96 lane pools and 96 coin-page pools");
  for (let i = 0; i < 96; i += 1) assert.ok(held().has(`pool:${poolOf(5_000 + i)}`), "every coin-page pool is held");
  // A fifth coin page on a full table takes its pools from the lanes' worst ranked, not a refusal.
  const fifth = join();
  const fifthPools = Array.from({ length: 24 }, (_, i) => poolOf(6_000 + i));
  fifth.sub.set({ pools: fifthPools, priceCoins: [], presale: null });
  assert.equal(held().size, MARKET_STREAM_BUDGET.maxTopics);
  for (const pool of fifthPools) assert.ok(held().has(`pool:${pool}`), "the coin page got every pool");
  assert.ok(held().has(`pool:${poolOf(80)}`), "the best ranked lane pool stays: at one fill, the newest launch");
  // When it leaves, the lanes take the room back.
  fifth.sub.stop();
  assert.equal(held().size, MARKET_STREAM_BUDGET.maxTopics);
  assert.ok(!fifthPools.some((pool) => held().has(`pool:${pool}`)));
  for (const tab of [lanes, ...pages]) tab.sub.stop();
});
