import assert from "node:assert/strict";
import test from "node:test";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { HOME_LANE_FLUSH_MS, HOME_LANE_MAX_POOLS, type HomeLaneCoin, type HomeLanesSnapshot } from "@blast/core/modules/social/contracts/home-lanes.ts";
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

test("lane subscribers receive the same sequence in all three metric formats", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  const legacy = join();
  const current = join();
  const baseline = join();
  hello(sockets[0]!);
  assert.equal(current.frames("hint")[0]?.home_lane_metrics, true);
  assert.equal(baseline.frames("hint")[0]?.home_lane_holder_baseline, true);
  const seed = membership(1, [1]);
  const launch = seed.lanes.new.coins[0]!;
  const holderBaseline = [40, 35, 18, 18_000, 30_000] as const;
  seed.lanes.new.coins[0] = { ...launch, s: { ...launch.s, h: 40, ht: 18_000, hk: 18, hb: [...holderBaseline] } };
  publish(seed);
  const wanted = { pools: [], priceCoins: [], presale: null, homeLanes: ["new"] as const };
  legacy.sub.set(wanted);
  current.sub.set({ ...wanted, homeLaneMetrics: true });
  baseline.sub.set({ ...wanted, homeLaneMetrics: true, homeLaneHolderBaseline: true });
  assert.deepEqual(baseline.frames("home_lane").at(-1).add[0].s.hb, holderBaseline);
  assert.ok(!("hb" in current.frames("home_lane").at(-1).add[0].s));
  assert.ok(!("hb" in legacy.frames("home_lane").at(-1).add[0].s));
  const first = { ...stats(1, 21, "11.00"), health: { holders: 42 }, volume_24h: { usd: "0.004", usd_complete: false } };
  sockets[0]!.receive(first);
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const old = legacy.frames("home_lane").at(-1);
  const updated = current.frames("home_lane").at(-1);
  assert.equal(updated.seq, old.seq);
  assert.equal(updated.stat[0].h, 42);
  assert.equal(updated.stat[0].ht, 21_000);
  assert.equal(updated.stat[0].hk, 21);
  assert.deepEqual(updated.stat[0].dv, ["0.004", false, 21, 21_000]);
  const richer = baseline.frames("home_lane").at(-1);
  assert.equal(richer.seq, updated.seq);
  assert.deepEqual(richer.stat[0].hb, holderBaseline);
  assert.ok(!("hb" in updated.stat[0]));
  assert.ok(!("ht" in old.stat[0]) && !("hk" in old.stat[0]) && !("dv" in old.stat[0]));

  sockets[0]!.receive({ ...stats(1, 22, "12.00"), holders: null });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const next = current.frames("home_lane").at(-1);
  assert.equal(next.stat[0].ht, 21_000, "a price-only update cannot re-date the holder sample");
  assert.equal(next.stat[0].hk, 21);
  assert.deepEqual(next.stat[0].dv, ["0.004", false, 21, 21_000], "the volume keeps its own checkpoint");
  sockets[0]!.receive({ ...first, ...envelope(23, "23:0:9:0"), market: { ...first.market, market_cap_usd: "12.00" } });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const refreshed = current.frames("home_lane").at(-1);
  assert.equal(refreshed.seq, next.seq + 1, "an unchanged figure still advances its observation");
  assert.equal(refreshed.stat[0].ht, 23_000);
  assert.equal(refreshed.stat[0].hk, 23);
  assert.deepEqual(refreshed.stat[0].dv, ["0.004", false, 23, 23_000]);

  const reconnect = join();
  reconnect.sub.set({ ...wanted, homeLaneMetrics: true });
  const snapshot = reconnect.frames("home_lane").at(-1);
  assert.equal(snapshot.seq, refreshed.seq);
  assert.deepEqual(snapshot.part, [0, 1]);
  assert.equal(snapshot.add[0].s.hk, 23);
  assert.deepEqual(snapshot.add[0].s.dv, refreshed.stat[0].dv);
  sockets[0]!.receive({ ...stats(1, 24, "12.00"), holders: null, holders_unavailable: true });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const unavailable = reconnect.frames("home_lane").at(-1).stat[0];
  assert.deepEqual([unavailable.h, unavailable.ht, unavailable.hk], [null, 24_000, 24]);
  assert.ok(!("hb" in baseline.frames("home_lane").at(-1).stat[0]));
  const staleRead = membership(2, [1]);
  const coin = staleRead.lanes.new.coins[0]!;
  staleRead.lanes.new.coins[0] = { ...coin, s: { ...coin.s, h: 40, ht: 18_000, hk: 18, hb: [...holderBaseline], m: "30.00" } };
  publish(staleRead);
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const laterTab = join();
  laterTab.sub.set({ ...wanted, homeLaneMetrics: true });
  assert.equal(laterTab.frames("home_lane").at(-1).add[0].s.h, null, "membership refresh cannot restore a reset count");

  sockets[0]!.receive({ ...stats(1, 25, "13.00"), holders: 51, holders_since_checkpoint: 25 });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const reinstalled = reconnect.frames("home_lane").at(-1).stat[0];
  assert.deepEqual([reinstalled.h, reinstalled.hk, reinstalled.hs], [51, 25, 25]);
  assert.ok(!("hb" in baseline.frames("home_lane").at(-1).stat[0]));
  assert.ok(!("hs" in legacy.frames("home_lane").at(-1).stat[0]));
  laterTab.sub.stop();
  legacy.sub.stop();
  current.sub.stop();
  baseline.sub.stop();
  reconnect.sub.stop();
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

test("indexed membership refreshes holder counts and volume on quiet pools", () => {
  const lanes = new HomeLanes(() => {});
  const sent: Uint8Array[] = [];
  lanes.join("new", (bytes) => sent.push(bytes), "current");
  const sample = (revision: number, holders: number | null, checkpoint: number, volume: string): HomeLanesSnapshot => {
    const snapshot = membership(revision, [1]);
    const coin = snapshot.lanes.new.coins[0]!;
    const at = checkpoint * 1_000;
    snapshot.lanes.new.coins[0] = { ...coin, s: { ...coin.s, h: holders, ht: at, hk: checkpoint, dv: [volume, false, checkpoint, at] } };
    return snapshot;
  };
  const received = () => JSON.parse(new TextDecoder().decode(sent.at(-1)!).split("\n")[1]!.slice(6));
  try {
    lanes.apply(sample(1, 41, 10, "5.00"));
    lanes.flush();
    assert.equal(received().add[0].s.h, 41);
    lanes.stats({ ...stats(1, 30, "77.00"), holders: null });
    lanes.flush();
    lanes.apply(sample(2, 42, 21, "8.00"));
    lanes.flush();
    const update = received().stat[0];
    assert.deepEqual([update.m, update.h, update.hk, update.dv], ["77.00", 42, 21, ["8.00", false, 21, 21_000]]);

    lanes.apply(sample(3, null, 25, "0.00"));
    lanes.flush();
    assert.deepEqual([received().stat[0].h, received().stat[0].hk], [null, 25]);
    const count = sent.length;
    lanes.apply(sample(4, 41, 24, "5.00"));
    lanes.flush();
    assert.equal(sent.length, count, "a newer membership revision cannot restore older observations");
  } finally {
    lanes.stop();
  }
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
  assert.deepEqual(added.order["1h"], [2, 0, 1]);
  assert.ok(pools.at(-1)!.includes(`blast_curve:${launchId}`));
  // The next read (older than the launch) lacks it and coin 1: the launch stays, coin 1 goes.
  lanes.apply(membership(2, [2]));
  lanes.flush();
  const next = body(sent.at(-1)!);
  assert.deepEqual(next.drop, [0]);
  assert.deepEqual(next.order["1h"], [2, 1]);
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
  // The 20 newest launches, plus the read's 2 coins until the next read leaves them out.
  assert.equal(snapshot.add.length, 22);
  assert.equal(snapshot.order["1h"].length, 20);
  lanes.stop();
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

test("every lane row streams: the lanes hold all 120 pools, and coin pages take topics back from the worst ranked", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  assert.equal(MARKET_STREAM_BUDGET.maxTopics, 192);
  assert.equal(HOME_LANE_MAX_POOLS, 120);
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
  // New and Graduating list the same 20 in every window; Graduated ranks a different 20 per window: 80.
  const graduated = (() => {
    const top = (window: number) => Array.from({ length: 20 }, (_, i) => window * 20 + i);
    return { coins: Array.from({ length: 80 }, (_, n) => laneCoin(2_001 + n, n)), order: { "5m": top(0), "1h": top(1), "6h": top(2), "24h": top(3) } };
  })();
  const twenty = (from: number) => lane(Array.from({ length: 20 }, (_, n) => from + n));
  const lanePools = [
    ...Array.from({ length: 20 }, (_, n) => poolOf(1 + n)), ...Array.from({ length: 20 }, (_, n) => poolOf(1_001 + n)),
    ...Array.from({ length: 80 }, (_, n) => poolOf(2_001 + n)),
  ];
  publish({ kind: "home_lanes", revision: 1, clock_ms: 5_000, lanes: { new: twenty(1), graduating: twenty(1_001), graduated } });
  lanes.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new", "graduating", "graduated"] });
  assert.equal(held().size, 120);
  for (const pool of lanePools) assert.ok(held().has(`pool:${pool}`), "every lane row's pool streams, the deepest Graduated rows included");
  // Three coin-page tabs at the per-socket ceiling (24 pools each) fill the table beside them.
  const pages = Array.from({ length: 3 }, (_, n) => {
    const tab = join();
    tab.sub.set({ pools: Array.from({ length: 24 }, (_, i) => poolOf(5_000 + n * 24 + i)), priceCoins: [], presale: null });
    return tab;
  });
  assert.equal(held().size, MARKET_STREAM_BUDGET.maxTopics, "120 lane pools and 72 coin-page pools");
  for (const pool of lanePools) assert.ok(held().has(`pool:${pool}`));
  // A fourth coin page on a full table takes its pools from the lanes' worst ranked, not a refusal.
  const fourth = join();
  const fourthPools = Array.from({ length: 24 }, (_, i) => poolOf(6_000 + i));
  fourth.sub.set({ pools: fourthPools, priceCoins: [], presale: null });
  assert.equal(held().size, MARKET_STREAM_BUDGET.maxTopics);
  for (const pool of fourthPools) assert.ok(held().has(`pool:${pool}`), "the coin page got every pool");
  assert.ok(held().has(`pool:${poolOf(1)}`) && held().has(`pool:${poolOf(1_001)}`), "New and Graduating keep their pools");
  assert.ok(held().has(`pool:${poolOf(2_001 + 20)}`), "Graduated's 1h leader keeps its pool");
  // Freed rank by rank from the bottom: ranks 15-20 of every Graduated window, nothing else.
  const freed = lanePools.filter((pool) => !held().has(`pool:${pool}`)).toSorted();
  const bottom = [0, 1, 2, 3].flatMap((window) => [14, 15, 16, 17, 18, 19].map((rank) => poolOf(2_001 + window * 20 + rank))).toSorted();
  assert.deepEqual(freed, bottom);
  // When it leaves, the lanes take the room back.
  fourth.sub.stop();
  assert.equal(held().size, MARKET_STREAM_BUDGET.maxTopics);
  for (const pool of lanePools) assert.ok(held().has(`pool:${pool}`));
  assert.ok(!fourthPools.some((pool) => held().has(`pool:${pool}`)));
  for (const tab of [lanes, ...pages]) tab.sub.stop();
});

test("lanes that want more than 120 pools hold 120, best ranked first", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  const lanes = join();
  hello(sockets[0]!);
  // Every lane ranks a different 20 per window: 240 pools wanted.
  const many = (from: number) => {
    const top = (window: number) => Array.from({ length: 20 }, (_, i) => window * 20 + i);
    return { coins: Array.from({ length: 80 }, (_, n) => laneCoin(from + n, n)), order: { "5m": top(0), "1h": top(1), "6h": top(2), "24h": top(3) } };
  };
  publish({ kind: "home_lanes", revision: 1, clock_ms: 5_000, lanes: { new: many(1), graduating: many(1_001), graduated: many(2_001) } });
  lanes.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new", "graduating", "graduated"] });
  const subscribed = sockets[0]!.sent.filter((sent) => sent.op === "subscribe").flatMap((sent) => (sent.topics as string[]).filter((topic) => topic.startsWith("pool:")));
  assert.equal(subscribed.length, HOME_LANE_MAX_POOLS);
  assert.ok(!subscribed.includes(`pool:${poolOf(2_001)}`), "Graduated comes after New and Graduating");
  lanes.sub.stop();
});

test("the feed reads the lanes body only when the publisher's revision or digest moves", async () => {
  // The probe's token is the publisher's `revision|digest`.
  const store = { revision: "1|a", body: JSON.stringify(membership(1, [1])) };
  let bodies = 0;
  let probes = 0;
  const redis = {
    execute: async (command: string[]) => {
      probes++;
      // EVALSHA sha 2 key state revision max
      if (command[5] === store.revision && store.body) return 1;
      bodies++;
      return [store.revision, store.body];
    },
  } as unknown as ConstructorParameters<typeof HomeLaneFeed>[0];
  const feed = new HomeLaneFeed(redis, "test", 1);
  const seen: number[] = [];
  feed.subscribe((snapshot) => seen.push(snapshot.revision));
  const polls = async (n: number) => {
    const target = probes + n;
    while (probes < target) await new Promise((resolve) => setTimeout(resolve, 1));
  };
  await polls(5);
  assert.equal(bodies, 1, "an unchanged revision skips the body");
  Object.assign(store, { revision: "2|b", body: JSON.stringify(membership(2, [2])) });
  await polls(5);
  assert.equal(bodies, 2);
  // A Redis flush restarts the revision: the same number with another digest is still read.
  Object.assign(store, { revision: "2|c", body: JSON.stringify({ ...membership(2, [3]), clock_ms: 9_000 }) });
  await polls(5);
  feed.stop();
  assert.equal(bodies, 3);
  assert.deepEqual(seen, [1, 2, 2]);
});

test("a streamed trade re-ranks Graduating by progress at the next flush", () => {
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

test("a read with Graduating's old order sends no order delta when the stream already ranks it", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  lanes.join("graduating", (bytes) => sent.push(new TextDecoder().decode(bytes)));
  const read = (revision: number) => {
    const snapshot = membership(revision, [1]);
    const coins = [50, 51].map((n, i) => ({ ...laneCoin(n, i), s: { ...laneCoin(n, i).s, p: 200 - 100 * i } }));
    return { ...snapshot, lanes: { ...snapshot.lanes, graduating: { coins, order: { "5m": [], "1h": [0, 1], "6h": [], "24h": [] } } } };
  };
  lanes.apply(read(1));
  lanes.flush();
  lanes.stats({ ...stats(51, 30, "50.00"), progress_bps: 4_000 });
  lanes.flush();
  const count = sent.length;
  lanes.apply(read(2));
  lanes.flush();
  lanes.stop();
  assert.ok(sent.slice(count).every((frame) => body(frame).order === undefined), "the stale read's order is not sent");
});
