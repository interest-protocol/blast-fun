import type { DisplayPriceReader } from "./display-price-feed.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { HOME_LANE_FLUSH_MS, HOME_LANE_MAX_POOLS, mergeHomeLaneStat, type HomeLaneCoin, type HomeLanesSnapshot, type HomeLaneStat } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { MarketStreamRelay, type MarketSubscription, type RelaySocket } from "./stream-relay.ts";
import { HomeLaneFeed, HomeLanes, withRead } from "./home-lanes.ts";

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
  closed = false;
  close() { this.closed = true; }
  receive(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(frame) } as Parameters<NonNullable<RelaySocket["onmessage"]>>[0]);
  }
}

function harness(prices?: DisplayPriceReader) {
  const sockets: Socket[] = [];
  let listener: ((snapshot: HomeLanesSnapshot) => void) | undefined;
  let staleness: ((stale: boolean) => void) | undefined;
  const feed = { subscribe: (fn: typeof listener, onStale: typeof staleness) => { listener = fn; staleness = onStale; } } as unknown as HomeLaneFeed;
  const relay = new MarketStreamRelay(() => {
    sockets.push(new Socket());
    return sockets.at(-1)!;
  }, { network: "mainnet", deployment: fingerprint }, prices, undefined, feed);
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
  /** The lanes' own upstream (the second socket, opened when a tab first follows a lane), greeted. */
  const laneUp = () => {
    const socket = sockets[1]!;
    socket.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
    return socket;
  };
  /** Pool topics a socket holds now. */
  const held = (socket: Socket) => {
    const topics = new Set<string>();
    for (const sent of socket.sent) for (const topic of (sent.topics as string[] | undefined) ?? []) {
      if (!topic.startsWith("pool:")) continue;
      if (sent.op === "subscribe") topics.add(topic);
      if (sent.op === "unsubscribe") topics.delete(topic);
    }
    return topics;
  };
  return { relay, sockets, join, hello, topics, laneUp, held, publish: (snapshot: HomeLanesSnapshot) => listener!(snapshot), stale: (value: boolean) => staleness!(value) };
}

test("tabs on a lane share one upstream topic per coin and the same encoded frames", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, topics, publish, laneUp } = harness();
  const a = join();
  const b = join();
  hello(sockets[0]!);
  assert.equal(a.frames("hint")[0]?.home_lanes, true);
  publish(membership(1, [1, 2, 3]));
  a.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new", "graduating", "graduated"] });
  b.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  assert.equal(sockets.length, 2, "one lane connection for every tab");
  const up = laneUp();
  // Every lane coin's pool, once, for both tabs, on the lanes' own connection only.
  assert.deepEqual(topics(up, "subscribe").toSorted(), [1, 2, 3, 50, 90, 91].map((n) => `pool:${poolOf(n)}`).toSorted());
  assert.ok(!topics(sockets[0]!, "subscribe").some((topic) => topic.startsWith("pool:")), "coin pages' connection holds no lane pool");
  assert.equal(a.frames("home_lane").length, 3, "each lane whole at once");
  assert.deepEqual(b.frames("home_lane").map((frame) => frame.lane), ["new"]);
  const from = [a.chunks.length, b.chunks.length];
  for (const [checkpoint, cap] of [[20, "11.00"], [21, "12.00"], [22, "13.00"]] as const) up.receive(stats(2, checkpoint, cap));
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
  const { sockets, join, hello, publish, laneUp } = harness();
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
  const up = laneUp();
  assert.deepEqual(baseline.frames("home_lane").at(-1).add[0].s.hb, holderBaseline);
  assert.ok(!("hb" in current.frames("home_lane").at(-1).add[0].s));
  assert.ok(!("hb" in legacy.frames("home_lane").at(-1).add[0].s));
  const first = { ...stats(1, 21, "11.00"), health: { holders: 42 }, volume_24h: { usd: "0.004", usd_complete: false } };
  up.receive(first);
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

  up.receive({ ...stats(1, 22, "12.00"), holders: null });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const next = current.frames("home_lane").at(-1);
  assert.equal(next.stat[0].ht, 21_000, "a price-only update cannot re-date the holder sample");
  assert.equal(next.stat[0].hk, 21);
  assert.deepEqual(next.stat[0].dv, ["0.004", false, 21, 21_000], "the volume keeps its own checkpoint");
  up.receive({ ...first, ...envelope(23, "23:0:9:0"), market: { ...first.market, market_cap_usd: "12.00" } });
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
  up.receive({ ...stats(1, 24, "12.00"), holders: null, holders_unavailable: true });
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

  up.receive({ ...stats(1, 25, "13.00"), holders: 51, holders_since_checkpoint: 25 });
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

test("a pool both a coin page and a lane hold streams on each connection; lane rows move with the lanes' own", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, topics } = harness();
  const page = join();
  const tab = join();
  hello(sockets[0]!);
  page.sub.set({ pools: [poolOf(2)], priceCoins: [], presale: null });
  publish(membership(1, [1, 2]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = laneUp();
  assert.ok(topics(up, "subscribe").includes(`pool:${poolOf(2)}`));
  const caps = () => tab.frames("home_lane").flatMap((frame) => [...(frame.add ?? []).map((coin: HomeLaneCoin) => ({ i: coin.i, m: coin.s.m })), ...(frame.stat ?? [])])
    .filter((each: { i: number }) => each.i === 1).map((each: { m: string | null }) => each.m);
  sockets[0]!.receive(stats(2, 20, "77.00"));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.notEqual(caps().at(-1), "77.00", "the coin page's copy is not the lanes' source");
  up.receive(stats(2, 20, "77.00"));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(caps().at(-1), "77.00");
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
  const { sockets, join, hello, topics, publish, laneUp } = harness();
  const keep = join();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = laneUp();
  assert.ok(topics(up, "subscribe").includes(`pool:${poolOf(1)}`));
  tab.sub.set({ pools: [], priceCoins: [], presale: null });
  assert.ok(up.closed, "the lanes' connection closes with the last lane tab");
  assert.ok(!sockets[0]!.closed, "the coin pages' connection stays");
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  assert.equal(sockets.length, 3, "a lane tab opens it again");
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

// This fails if a key read near its expiry earns a whole freshness window when Redis then fails.
test("a key read with little life left goes stale when that life ends, if Redis cannot be read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let reply: () => unknown = () => ["1|a", JSON.stringify(membership(1, [1])), 3_000];
  const redis = { execute: async () => reply() } as unknown as ConstructorParameters<typeof HomeLaneFeed>[0];
  const feed = new HomeLaneFeed(redis, "test", 1_000);
  const seen: boolean[] = [];
  feed.subscribe(() => {}, (stale) => seen.push(stale));
  const poll = async (ms: number) => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    t.mock.timers.tick(ms);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  await poll(1_000);
  reply = () => {
    throw new Error("redis down");
  };
  for (let s = 0; s < 2; s++) await poll(1_000);
  assert.deepEqual(seen, [], "still inside the key's last known life");
  for (let s = 0; s < 3; s++) await poll(1_000);
  feed.stop();
  assert.deepEqual(seen, [true], "stale once the key would have lapsed, long before the freshness window");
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
  value = JSON.stringify({ ...membership(1, [2]), clock_ms: 4_000 });
  await settle();
  assert.deepEqual(seen, [true], "a regressed board cannot clear an outage");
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

const graduatedEighty = (from: number) => {
  const top = (window: number) => Array.from({ length: 20 }, (_, i) => window * 20 + i);
  return { coins: Array.from({ length: 80 }, (_, n) => laneCoin(from + n, n)), order: { "5m": top(0), "1h": top(1), "6h": top(2), "24h": top(3) } };
};

test("every lane row streams however many coin pages fill the coin pages' connection", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, held } = harness();
  assert.equal(MARKET_STREAM_BUDGET.maxTopics, 192);
  assert.equal(HOME_LANE_MAX_POOLS, 120);
  const pages = Array.from({ length: 8 }, () => join());
  const lanes = join();
  hello(sockets[0]!);
  pages.forEach((tab, n) => tab.sub.set({ pools: Array.from({ length: 24 }, (_, i) => poolOf(5_000 + n * 24 + i)), priceCoins: [], presale: null }));
  assert.equal(held(sockets[0]!).size, MARKET_STREAM_BUDGET.maxTopics, "coin pages fill their table");
  // New and Graduating list the same 20 in every window; Graduated ranks a different 20 per window: 80.
  const twenty = (from: number) => lane(Array.from({ length: 20 }, (_, n) => from + n));
  publish({ kind: "home_lanes", revision: 1, clock_ms: 5_000, lanes: { new: twenty(1), graduating: twenty(1_001), graduated: graduatedEighty(2_001) } });
  lanes.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new", "graduating", "graduated"] });
  const up = laneUp();
  const lanePools = [1, 1_001].flatMap((from) => Array.from({ length: 20 }, (_, n) => poolOf(from + n))).concat(Array.from({ length: 80 }, (_, n) => poolOf(2_001 + n)));
  assert.deepEqual([...held(up)].toSorted(), lanePools.map((pool) => `pool:${pool}`).toSorted(), "every lane row's pool, the deepest Graduated rows included");
  assert.equal(held(sockets[0]!).size, MARKET_STREAM_BUDGET.maxTopics, "no coin page gave up a topic");
  for (const sent of up.sent) assert.ok(new TextEncoder().encode(JSON.stringify(sent)).byteLength <= 4_096, "each operation fits the reader's frame");
  // A coin page leaving changes nothing on the lanes' connection.
  const before = up.sent.length;
  pages[0]!.sub.stop();
  assert.equal(up.sent.length, before);
  for (const tab of [lanes, ...pages.slice(1)]) tab.sub.stop();
});

test("lanes that want more than 120 pools hold 120, best ranked first", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, held } = harness();
  const lanes = join();
  hello(sockets[0]!);
  // Every lane ranks a different 20 per window: 240 pools wanted.
  publish({ kind: "home_lanes", revision: 1, clock_ms: 5_000, lanes: { new: graduatedEighty(1), graduating: graduatedEighty(1_001), graduated: graduatedEighty(2_001) } });
  lanes.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new", "graduating", "graduated"] });
  const subscribed = held(laneUp());
  assert.equal(subscribed.size, HOME_LANE_MAX_POOLS);
  assert.ok(!subscribed.has(`pool:${poolOf(2_001)}`), "Graduated comes after New and Graduating");
  lanes.sub.stop();
});

test("the lanes' connection asks again for a refused pool, resubscribes after a reconnect, and drops another deployment", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, held, topics } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1, 2]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = sockets[1]!;
  up.receive(stats(1, 20, "99.00"));
  assert.equal(up.sent.length, 0, "nothing before the hello");
  laneUp();
  const refused = `pool:${poolOf(2)}`;
  // The reader keeps a pool whose snapshot failed or is not yet indexed subscribed: its stats still reach the row.
  for (const reason of ["unavailable", "not_found"]) up.receive({ type: "snapshot_unavailable", topic: refused, reason });
  up.receive(stats(2, 25, "42.00"));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.ok(tab.frames("home_lane").some((frame) => (frame.stat ?? []).some((each: { m: string }) => each.m === "42.00")));
  up.receive({ type: "error", error: { code: "invalid_parameter", message: "no" }, topics: [refused] });
  // Both connections answer every beat while the clock runs.
  const beat = () => {
    t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
    for (const socket of [sockets[0]!, up]) socket.receive({ type: "pong" });
  };
  beat();
  assert.equal(topics(up, "subscribe").filter((topic) => topic === refused).length, 1, "it waits a minute");
  while (Date.now() < 61_000 + MARKET_STREAM_BUDGET.heartbeatMs) beat();
  assert.equal(sockets.length, 2, "no connection was lost");
  assert.equal(topics(up, "subscribe").filter((topic) => topic === refused).length, 2, "then asks again");
  // The reader asks for a reconnect: a new socket takes every pool again.
  up.receive({ type: "reconnect" });
  assert.ok(up.closed);
  t.mock.timers.tick(5_000);
  assert.equal(sockets.length, 3);
  const next = sockets[2]!;
  next.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  assert.deepEqual([...held(next)].toSorted(), [1, 2, 50, 90, 91].map((n) => `pool:${poolOf(n)}`).toSorted());
  // A frame from another deployment ends the socket; its numbers never reach a row.
  next.receive({ ...stats(1, 30, "55.00"), provenance: { ...provenance(30), deployment_fingerprint: "b".repeat(64) } });
  assert.ok(next.closed);
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.ok(!tab.frames("home_lane").some((frame) => (frame.stat ?? []).some((each: { m: string }) => each.m === "55.00" || each.m === "99.00")));
  tab.sub.stop();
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

test("New re-ranks by live progress and restores launch order on a tie", () => {
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)));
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
  lanes.stop();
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

test("the lanes' connection backs off when it keeps dying after its hello, and starts over once it stayed up", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  // The coin pages' connection answers its pings while the clock runs, so only the lanes' reconnects count.
  const advance = (ms: number) => {
    for (let left = ms; left > 0; left -= 1_000) {
      t.mock.timers.tick(Math.min(1_000, left));
      sockets[0]!.receive({ type: "pong" });
    }
  };
  // Each delay is 250 ms × 2^attempt (at most 5 s), times 1 to 1.5.
  for (const base of [250, 500, 1_000, 2_000, 4_000, 5_000, 5_000]) {
    const up = sockets.at(-1)!;
    up.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
    up.receive({ type: "resync_required" });
    const count = sockets.length;
    advance(base - 1);
    assert.equal(sockets.length, count, `no reconnect before ${base} ms`);
    advance(base / 2 + 1);
    assert.equal(sockets.length, count + 1, `a reconnect by ${base * 1.5} ms`);
  }
  // A socket that stays up a minute (answering every beat) resets the backoff.
  const up = sockets.at(-1)!;
  up.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  for (let at = 0; at <= 60_000; at += MARKET_STREAM_BUDGET.heartbeatMs) {
    t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
    for (const socket of [sockets[0]!, up]) socket.receive({ type: "pong" });
  }
  up.receive({ type: "reconnect" });
  const count = sockets.length;
  advance(375);
  assert.equal(sockets.length, count + 1, "back to the first step");
  tab.sub.stop();
});

test("the reader's errors: a busy refusal waits seconds, another a minute, a topicless busy one keeps the socket", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, topics } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1, 2]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = laneUp();
  const [one, two] = [`pool:${poolOf(1)}`, `pool:${poolOf(2)}`];
  const asked = (topic: string) => topics(up, "subscribe").filter((each) => each === topic).length;
  const beat = () => {
    t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
    for (const socket of [sockets[0]!, up]) socket.receive({ type: "pong" });
  };
  up.receive({ type: "error", error: { code: "not_ready", message: "busy" }, topics: [one] });
  up.receive({ type: "error", error: { code: "invalid_parameter", message: "no" }, topics: [two] });
  beat();
  beat();
  assert.deepEqual([asked(one), asked(two)], [2, 1], "a busy refusal is asked again within two beats");
  while (Date.now() < 61_000 + MARKET_STREAM_BUDGET.heartbeatMs) beat();
  assert.equal(asked(two), 2, "another refusal after a minute");
  // A busy reader that names no topics changes nothing: the socket stays and nothing is asked again.
  up.receive({ type: "error", error: { code: "not_ready", message: "busy" } });
  beat();
  beat();
  assert.ok(!up.closed);
  assert.deepEqual([asked(one), asked(two)], [2, 2]);
  // Any other topicless error ends the socket.
  up.receive({ type: "error", error: { code: "internal", message: "x" } });
  assert.ok(up.closed);
  tab.sub.stop();
});

test("a live curve stage on the lanes' connection moves its row; a replayed one does not", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = laneUp();
  const stage = (checkpoint: number, lifecycle: string, replayed?: boolean) => ({
    type: "lifecycle", pool_key: poolOf(1), lifecycle, ...(replayed && { replayed }), ...envelope(checkpoint, `${checkpoint}:0:9:0`),
  });
  const stages = () => tab.frames("home_lane").flatMap((frame) => frame.stat ?? []).map((each: { l: string }) => each.l);
  up.receive(stage(20, "migration_ready", true));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.ok(!stages().includes("migration_ready"), "a replay is history");
  up.receive(stage(21, "migration_ready"));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(stages().at(-1), "migration_ready");
  tab.sub.stop();
});

test("trader stats reach a tab that asks for them, under the same sequence a row-stats tab sees without them", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp } = harness();
  const rows = join();
  const traders = join();
  hello(sockets[0]!);
  assert.equal(traders.frames("hint")[0]?.home_lane_trader_stats, true);
  publish(membership(1, [1]));
  const wanted = { pools: [], priceCoins: [], presale: null, homeLanes: ["new"] as const };
  rows.sub.set({ ...wanted, homeLaneRowStats: true });
  traders.sub.set({ ...wanted, homeLaneRowStats: true, homeLaneTraderStats: true });
  laneUp().receive({
    ...stats(1, 21, "11.00"), quote_usd: { price: "100000000", expo: -8, publish_time: 1, age_ms: 0 }, quote_decimals: "9",
    health: { holders: 42, top10_bps: "1800", sniper_bps: "400" }, windows: { "5m": { buyers: 3, sellers: 1, net_quote_flow: "-2000000000" } },
  });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const plain = rows.frames("home_lane").at(-1);
  const full = traders.frames("home_lane").at(-1);
  assert.equal(full.seq, plain.seq);
  assert.deepEqual([full.stat[0].t10, full.stat[0].sn, full.stat[0].fl], [1_800, 400, { "5m": [3, 1, "-2.00"] }]);
  assert.ok(!("t10" in plain.stat[0]) && !("fl" in plain.stat[0]));
  assert.equal(plain.stat[0].m, "11.00", "the row-stats tab still gets the price move");
  rows.sub.stop();
  traders.sub.stop();
});

test("a newer frame that omits the 5m window keeps the held 5m buckets rolling", (t) => {
  const minute = 1_800_000_000_000;
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: minute + 2_000 });
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  const fiveMinutes = () => sent.map(body).flatMap((frame) => frame.stat ?? []).map((stat: { w: Record<string, unknown> }) => stat.w["5m"]).filter(Boolean);
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)), "traderStats");
  try {
    lanes.apply(membership(1, [1]));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    lanes.stats({
      ...stats(1, 30, "11.00"), timestamp_ms: minute + 1_000,
      windows: { "5m": { volume_usd: "0", trades: 2, change_bps: null, minutes: [{ minute_ms: minute - 60_000, volume_usd: "3.00", trades: 1 }, { minute_ms: minute, volume_usd: "2.00", trades: 1 }] } },
    });
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    // Newer, but its 5m block is missing (it failed to parse, or the frame carried only 1m).
    lanes.stats({
      ...stats(1, 31, "11.00"), timestamp_ms: minute + 1_500,
      windows: { "1m": { volume_usd: "0", trades: 1, change_bps: null, slices: [{ slice_ms: minute, volume_usd: "1.00", trades: 1 }] } },
    });
    t.mock.timers.tick(minute + 240_000 + HOME_LANE_FLUSH_MS - Date.now());
    assert.deepEqual(fiveMinutes().at(-1), ["2.00", null], "the first minute still leaves on time");
    t.mock.timers.tick(minute + 300_000 + HOME_LANE_FLUSH_MS - Date.now());
    assert.deepEqual(fiveMinutes().at(-1), ["0", null], "and the last one");
  } finally {
    lanes.stop();
  }
});

test("a quiet coin's 5m volume rolls off with the clock: hints pushes each fall in the next flush, with no new frame", (t) => {
  const minute = 1_800_000_000_000;
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: minute + 2_000 });
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  const fiveMinutes = () => sent.map(body).flatMap((frame) => frame.stat ?? []).map((stat: { w: Record<string, unknown> }) => stat.w["5m"]);
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)), "traderStats");
  const traded = (checkpoint: number, minutes: readonly (readonly [number, string])[]) => ({
    ...stats(1, checkpoint, "11.00"), timestamp_ms: minute + 1_000,
    windows: { "5m": { volume_usd: "0", trades: minutes.length, change_bps: null, minutes: minutes.map(([start, usd]) => ({ minute_ms: start, volume_usd: usd, trades: 1 })) } },
  });
  try {
    lanes.apply(membership(1, [1]));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    lanes.stats(traded(30, [[minute - 60_000, "3.005"], [minute, "2.004"]]));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    assert.deepEqual(fiveMinutes(), [["5.00", null]], "the exact sum, cut to the cent");
    // An older frame's buckets never replace the newest.
    lanes.stats(traded(29, [[minute, "900.00"]]));
    t.mock.timers.tick(minute + 240_000 - Date.now());
    assert.equal(fiveMinutes().length, 1, "the first minute still counts at minute_ms + 300000");
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    assert.deepEqual(fiveMinutes(), [["5.00", null], ["2.00", null]], "it leaves once the clock passes, pushed in the next flush");
    t.mock.timers.tick(minute + 300_000 + HOME_LANE_FLUSH_MS - Date.now());
    assert.deepEqual(fiveMinutes().at(-1), ["0", null], "the last minute gone: zero");
    const count = sent.length;
    t.mock.timers.tick(10 * HOME_LANE_FLUSH_MS);
    assert.equal(sent.length, count, "nothing left to roll, nothing sent");
  } finally {
    lanes.stop();
  }
});

// This fails if a stage frame stamps its own checkpoint on the row: market figures observed before that
// checkpoint, but after the row's own, would be refused and the lane would keep the older buckets.
test("a lifecycle frame moves only the stage: a stats frame newer than the row's figures still lands", (t) => {
  const minute = 1_800_000_000_000;
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: minute + 2_000 });
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  const rows = () => sent.map(body).flatMap((frame) => frame.stat ?? []) as { k: number; l: string | null; w: Record<string, unknown> }[];
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)), "traderStats");
  const traded = (checkpoint: number, minutes: readonly (readonly [number, string])[]) => ({
    ...stats(1, checkpoint, "11.00"), timestamp_ms: minute + 1_000,
    windows: { "5m": { volume_usd: "0", trades: minutes.length, change_bps: null, minutes: minutes.map(([start, usd]) => ({ minute_ms: start, volume_usd: usd, trades: 1 })) } },
  });
  try {
    lanes.apply(membership(1, [1]));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    lanes.stats(traded(30, [[minute - 60_000, "3.00"], [minute, "2.00"]]));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    lanes.lifecycle(poolOf(1), "migration_ready", 40);
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    assert.deepEqual([rows().at(-1)?.k, rows().at(-1)?.l], [30, "migration_ready"], "the stage moves, the figures keep their checkpoint");
    lanes.stats(traded(35, [[minute - 60_000, "3.00"], [minute, "7.00"]]));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    const last = rows().at(-1);
    assert.deepEqual([last?.k, last?.w["5m"]], [35, ["10.00", null]], "the newer figures land");
    assert.equal(last?.l, "migration_ready", "and the stage never goes back");
  } finally {
    lanes.stop();
  }
});

test("a read that retires a rolling window says so in the delta, and a connected tab ends where a fresh one starts", () => {
  const streamed: HomeLaneStat = { k: 30, t: 1_000, l: "live", m: "10.00", c: null, h: 1, p: 100, w: { "5m": ["5.00", null], "1h": ["9.00", null] }, wu: { "5m": 1_300_000 } };
  // Priced later (its pool stopped streaming), and its 5m volume is unknown.
  const read: HomeLaneStat = { k: 0, t: 2_000, l: "live", m: "11.00", c: null, h: 1, p: 100, w: { "5m": [null, null], "1h": ["8.00", null] } };
  const { stat, owned } = withRead(streamed, read, 9_000);
  assert.deepEqual(stat.w["5m"], [null, null]);
  assert.equal(stat.wu?.["5m"], 0, "0: the stream's buckets no longer own the window");
  assert.deepEqual([...owned].sort(), ["1h", "5m"]);
  const connected = mergeHomeLaneStat(streamed, stat);
  assert.deepEqual([connected.w["5m"], connected.wu?.["5m"]], [[null, null], 0], "the delta replaces the held volume and its deadline");
  // A later read at the same price time still replaces a window the reads own, so a quiet coin's volume keeps falling.
  const later = withRead(stat, { ...read, w: { "5m": ["1.00", null], "1h": ["7.00", null] } }, 10_000, owned);
  assert.deepEqual([later.stat.w["5m"], later.stat.w["1h"]], [["1.00", null], ["7.00", null]]);
});

// This fails if the first read's windows are not the reads': a stream frame carrying only 5m would then
// pin the read's 24h volume, and no later read at the same price time could correct it.
test("the windows a coin's first read supplies stay the reads' until a frame carries them", () => {
  const first: HomeLaneStat = { k: 0, t: 1_000, l: "live", m: "10.00", c: null, h: 1, p: 100, w: { "24h": ["100.00", null] } };
  const { stat, owned } = withRead(first, first, 9_000);
  assert.deepEqual([...owned], ["24h"]);
  // A frame moved the checkpoint with only its 5m window; the 24h volume is still the read's.
  const streamed: HomeLaneStat = { ...stat, k: 10, w: { ...stat.w, "5m": ["5.00", null] } };
  const later = withRead(streamed, { ...first, w: { "24h": ["90.00", null] } }, 10_000, owned);
  assert.deepEqual(later.stat.w["24h"], ["90.00", null]);
  assert.deepEqual(later.stat.w["5m"], ["5.00", null], "the streamed window stays the stream's");
});

test("a window a read took is the stream's again once a frame gives it a volume; one no frame gave one stays the reads'", (t) => {
  const minute = 1_800_000_000_000;
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: minute + 2_000 });
  const lanes = new HomeLanes(() => {});
  const sent: string[] = [];
  const body = (text: string) => JSON.parse(text.slice(text.indexOf("data: ") + 6));
  const last = (window: string) => sent.map(body).flatMap((frame) => frame.stat ?? []).map((stat: { w: Record<string, unknown> }) => stat.w[window]).filter(Boolean).at(-1);
  lanes.join("new", (bytes) => sent.push(new TextDecoder().decode(bytes)), "traderStats");
  const read = (revision: number, s: HomeLaneStat): HomeLanesSnapshot => {
    const snapshot = membership(revision, [1]);
    return { ...snapshot, lanes: { ...snapshot.lanes, new: { ...snapshot.lanes.new, coins: [{ ...snapshot.lanes.new.coins[0]!, s }] } } };
  };
  const traded = (checkpoint: number, atMs: number, usd: string) => ({
    ...stats(1, checkpoint, "11.00"), timestamp_ms: atMs,
    windows: { "5m": { volume_usd: usd, trades: 1, change_bps: null, minutes: [{ minute_ms: minute, volume_usd: usd, trades: 1 }] } },
  });
  try {
    lanes.apply(membership(1, [1]));
    lanes.stats(traded(30, minute + 1_000, "2.00"));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    // Priced later than the stream (its pool stopped streaming): the read takes 5m and 1h.
    lanes.apply(read(2, { k: 0, t: minute + 1_500, l: "live", m: "11.00", c: null, h: 1, p: 100, w: { "5m": ["1.00", null], "1h": ["7.00", null] } }));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    assert.deepEqual([last("5m"), last("1h")], [["1.00", null], ["7.00", null]]);
    // A newer stream frame carries 5m only: 5m is the stream's again, 1h stays the reads'.
    lanes.stats(traded(40, minute + 1_800, "4.00"));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    assert.deepEqual(last("5m"), ["4.00", null]);
    // A frame that carries 1h with no volume keeps the held one, so 1h stays the reads'.
    const unknownHour = traded(41, minute + 1_800, "4.00");
    lanes.stats({ ...unknownHour, windows: { ...unknownHour.windows, "1h": { volume_usd: null, trades: 0, change_bps: null } } });
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    // A later read at the same price time replaces only the window the reads still own.
    lanes.apply(read(3, { k: 0, t: minute + 1_500, l: "live", m: "11.00", c: null, h: 1, p: 100, w: { "5m": ["0.50", null], "1h": ["6.00", null] } }));
    t.mock.timers.tick(HOME_LANE_FLUSH_MS);
    assert.deepEqual([last("5m"), last("1h")], [["4.00", null], ["6.00", null]], "the stream's 5m stands; the reads' 1h keeps falling");
  } finally {
    lanes.stop();
  }
});

test("a quiet live curve gets its dated tape counts from the pool snapshot, even at zero", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1, 2]));
  const wanted = { pools: [], priceCoins: [], presale: null, homeLanes: ["new"] as const, homeLaneRowStats: true };
  tab.sub.set(wanted);
  const up = laneUp();
  const snapshot = (checkpoint: number, buys: number, n = 1) => ({
    type: "snapshot", topic: `pool:${poolOf(n)}`, ...envelope(checkpoint, "8:0:1:0"),
    summary: { pool_key: poolOf(n), coin: coinOf(n), lifecycle: "live", windows: { "24h": { buys, sells: 0 } } },
  });
  const take = () => tab.frames("home_lane").at(-1);
  const initial = take().seq;
  const good = snapshot(20, 0);
  up.receive({ ...good, summary: null });
  up.receive({ ...good, topic: `pool:${poolOf(2)}` });
  up.receive({ ...good, summary: { ...good.summary, coin: coinOf(2) } });
  up.receive({ ...good, summary: { ...good.summary, lifecycle: "migrated" } });
  up.receive({ ...good, summary: { ...good.summary, windows: { "24h": { buys: 0 } } } });
  up.receive({ ...good, timestamp_ms: 99 });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(take().seq, initial, "missing, partial, mismatched and foreign-time counts stay unknown");

  up.receive(good);
  up.receive(snapshot(20, 4, 2));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(take().stat?.length, 2, "both observed rows update before a trade arrives");
  const [zero, active] = take().stat;
  assert.deepEqual([zero.n["24h"], zero.nt, zero.k, zero.t, zero.m], [[0, 0], 20_000, 0, 1, "10.00"]);
  assert.deepEqual(active.n["24h"], [4, 0]);
  publish(membership(2, [1, 2]));
  const later = join();
  later.sub.set(wanted);
  const baseline = later.frames("home_lane")[0].add[0].s;
  assert.deepEqual([baseline.n["24h"], baseline.nt], [[0, 0], 20_000], "the next read and a late join retain the baseline");
  const moved = membership(3, [1]);
  publish({ ...moved, lanes: { ...moved.lanes, graduating: lane([2]) } });
  const graduating = join();
  graduating.sub.set({ ...wanted, homeLanes: ["graduating"] });
  assert.deepEqual(graduating.frames("home_lane")[0].add[0].s.n["24h"], [4, 0], "the pool never unsubscribed during a lane change");
  graduating.sub.stop();
  const changed = { ...laneCoin(2, 0), pool: poolOf(3) };
  publish({ ...moved, revision: 4, lanes: { ...moved.lanes, graduating: { ...lane([2]), coins: [changed] } } });
  const changedTab = join();
  changedTab.sub.set({ ...wanted, homeLanes: ["graduating"] });
  assert.equal(changedTab.frames("home_lane")[0].add[0].s.n, undefined, "a different pool needs its own observation");
  changedTab.sub.stop();
  const olderPrice = mergeHomeLaneStat({ ...laneCoin(1, 0).s, t: 99_000 }, zero);
  assert.deepEqual([olderPrice.t, olderPrice.n?.["24h"], olderPrice.nt], [99_000, [0, 0], 20_000]);
  up.receive({ ...stats(1, 19, "9.00"), window_24h: { buys: 4, sells: 1 } });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const old = take().stat[0];
  assert.deepEqual([old.n["24h"], old.nt, old.m], [[0, 0], 20_000, "9.00"], "an earlier count cannot overwrite a later snapshot");
  up.receive({ ...stats(1, 21, "11.00"), window_24h: { buys: 1, sells: 0 } });
  up.receive(snapshot(19, 0));
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  const live = take().stat[0];
  assert.deepEqual([live.n["24h"], live.nt, live.k, live.m], [[1, 0], 21_000, 21, "11.00"]);
  const replacement = { ...laneCoin(1, 0), pool: poolOf(4) };
  publish({ ...moved, revision: 5, lanes: { ...moved.lanes, new: { ...lane([1]), coins: [replacement] } } });
  t.mock.timers.tick(HOME_LANE_FLUSH_MS);
  assert.equal(take().add[0].s.n, undefined, "a prior market checkpoint cannot restore another pool's counts");
  later.sub.stop();
  tab.sub.stop();
});

test("heartbeats carry only flushed lane sequences and leave non-lane clients unchanged", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp } = harness();
  const tab = join();
  const other = join();
  hello(sockets[0]!);
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  publish(membership(1, [1]));
  sockets[0]!.receive({ type: "pong" });
  assert.deepEqual(tab.frames("heartbeat").at(-1).lane_seq, {}, "baseline still queued");
  const up = laneUp();
  up.receive({ type: "pong", market_checkpoint: 1 });
  t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
  up.receive(stats(1, 21, "42.00"));
  sockets[0]!.receive({ type: "pong" });
  const first = tab.frames("home_lane").at(-1).seq;
  assert.deepEqual(tab.frames("heartbeat").at(-1).lane_seq, { new: first });
  assert.deepEqual(other.frames("heartbeat").at(-1), {});
  t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
  sockets[0]!.receive({ type: "pong" });
  assert.deepEqual(tab.frames("heartbeat").at(-1).lane_seq, { new: first + 1 });
  tab.sub.stop();
  other.sub.stop();
});

test("one heartbeat carries both the lane sequences and the price time to a Home tab", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 50_000 });
  const coin_type = `0x${"5".repeat(64)}::coin::COIN`;
  const { sockets, join, hello, publish } = harness(async () => ({
    checkpoint: 9, checkpoint_ms: 49_000, prices: [{ coin_type, usd_price: "2", as_of_ms: 40_000 }],
  }));
  const tabs = [join(), join(), join(), join()] as const;
  const [home, lanesOnly, pricesOnly, neither] = tabs;
  hello(sockets[0]!);
  const set = { pools: [], presale: null };
  home.sub.set({ ...set, priceCoins: [coin_type], homeLanes: ["new"] });
  lanesOnly.sub.set({ ...set, priceCoins: [], homeLanes: ["new"] });
  pricesOnly.sub.set({ ...set, priceCoins: [coin_type] });
  publish(membership(1, [1]));
  t.mock.timers.tick(1);
  await new Promise(setImmediate);
  sockets[0]!.receive({ type: "pong" });
  const prices = { checkpoint: 9, checkpoint_ms: 49_000, sent_ms: 50_001 };
  assert.deepEqual(tabs.map((tab) => tab.frames("heartbeat").at(-1)), [{ lane_seq: {}, prices }, { lane_seq: {} }, { prices }, {}]);
  assert.equal(neither.frames("prices").length, 0);
  for (const tab of tabs) tab.sub.stop();
});

test("a stopped market checkpoint reconnects only the Home reader and recovery waits for both sources", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, stale } = harness();
  const tab = join();
  const other = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  const wanted = { pools: [], priceCoins: [], presale: null, homeLanes: ["new"] } as const;
  tab.sub.set(wanted);
  const up = laneUp();
  const states = () => tab.frames("status").filter(frame => frame.home_lanes).map(frame => frame.state);
  up.receive({ type: "pong", market_checkpoint: 20 });
  for (let i = 1; i <= 8; i++) {
    t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
    sockets[0]!.receive({ type: "pong", market_checkpoint: 20 + i });
    up.receive({ type: "pong", market_checkpoint: 20 });
  }
  assert.equal(up.closed, true);
  assert.equal(sockets[0]!.closed, false);
  assert.deepEqual(states(), ["fresh", "stale"]);
  assert.ok(!other.frames("status").some(frame => frame.state === "stale"));
  const late = join();
  late.sub.set(wanted);
  assert.equal(late.frames("status").at(-1).state, "stale");
  t.mock.timers.tick(400);
  const replacement = sockets[2]!;
  replacement.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  replacement.receive({ type: "pong", market_checkpoint: 19 });
  assert.equal(states().at(-1), "stale", "a lagging replica cannot recover the feed");
  stale(true);
  t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
  sockets[0]!.receive({ type: "pong", market_checkpoint: 29 });
  replacement.receive(stats(1, 28, "123.00"));
  replacement.receive({ type: "pong", market_checkpoint: 29 });
  assert.deepEqual(states(), ["fresh", "stale"], "board still missing");
  stale(false);
  assert.deepEqual(states(), ["fresh", "stale", "fresh"]);
  assert.equal(tab.frames("home_lane").at(-1).stat[0].m, "123.00");
  assert.match(new TextDecoder().decode(tab.chunks.at(-1)), /"fresh"/, "catch-up data precedes recovery");
  replacement.receive({ type: "reconnect" });
  stale(true);
  stale(false);
  assert.equal(states().at(-1), "stale", "the board cannot clear a reader outage");
  for (const client of [tab, other, late]) client.sub.stop();
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 3, "no retry once idle");
});

test("a replacement must catch up to market data received after the last pong, including on a legacy reader", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = laneUp();
  const status = () => tab.frames("status").filter(frame => frame.home_lanes).at(-1).state;
  up.receive({ type: "pong", market_checkpoint: 20 });
  up.receive(stats(1, 28, "123.00"));
  up.receive({ type: "reconnect" });
  t.mock.timers.tick(400);
  const next = sockets[2]!;
  next.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  next.receive({ type: "pong", market_checkpoint: 21 });
  assert.equal(status(), "stale");
  t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
  sockets[0]!.receive({ type: "pong" });
  next.receive({ type: "pong", market_checkpoint: 28 });
  assert.equal(status(), "fresh");
  next.receive({ type: "reconnect" });
  t.mock.timers.tick(800);
  const legacy = sockets[3]!;
  legacy.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  legacy.receive({ type: "pong" });
  const beat = () => {
    t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
    for (const socket of [sockets[0]!, legacy]) socket.receive({ type: "pong" });
  };
  for (let i = 0; i < 10; i++) beat();
  assert.equal(status(), "stale");
  assert.equal(legacy.closed, false);
  legacy.receive({ ...stats(1, 35, "125.00"), coin: undefined });
  legacy.receive({ type: "snapshot", topic: `pool:${poolOf(1)}`, ...envelope(36, "36:0:0:0"), summary: {} });
  beat();
  assert.equal(status(), "stale", "a valid envelope alone is insufficient");
  legacy.receive(stats(1, 29, "125.00"));
  beat();
  assert.equal(status(), "fresh");
  tab.sub.stop();
});

// This fails if a reader that took one pool but was too busy for another can clear the lane's staleness:
// the status covers every row, and the refused pool's row has no numbers.
test("a lane stays stale while a wanted pool waits on a busy reader, and is fresh once it is held", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, topics } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1, 2]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = laneUp();
  const states = () => tab.frames("status").filter(frame => frame.home_lanes).map(frame => frame.state);
  const two = `pool:${poolOf(2)}`;
  const asked = (topic: string) => topics(up, "subscribe").filter((each) => each === topic).length;
  const busy = { code: "not_ready" };
  let checkpoint = 1;
  const beat = (between?: () => void) => {
    t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
    between?.();
    sockets[0]!.receive({ type: "pong" });
    up.receive({ type: "pong", market_checkpoint: checkpoint++ });
  };
  up.receive({ type: "error", error: busy, topics: topics(up, "subscribe") });
  assert.equal(states().at(-1), "stale");
  // The beat that asks again: the reader takes pool 1 and is still too busy for pool 2.
  for (let i = 0; i < 5 && asked(two) < 2; i++) beat(() => {
    if (asked(two) === 2) up.receive({ type: "error", error: busy, topics: [two] });
  });
  assert.equal(asked(two), 2);
  assert.equal(states().at(-1), "stale", "progress on pool 1 alone cannot clear it");
  for (let i = 0; i < 5 && asked(two) < 3; i++) beat();
  beat();
  assert.equal(states().at(-1), "fresh", "fresh once the reader holds both");
  tab.sub.stop();
});

test("global progress cannot mask a reader that refused every Home pool", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello, publish, laneUp, topics } = harness();
  const tab = join();
  hello(sockets[0]!);
  publish(membership(1, [1]));
  tab.sub.set({ pools: [], priceCoins: [], presale: null, homeLanes: ["new"] });
  const up = laneUp();
  const states = () => tab.frames("status").filter(frame => frame.home_lanes).map(frame => frame.state);
  const requested = topics(up, "subscribe");
  const error = { code: "not_ready" };
  up.receive({ type: "error", error, topics: requested.slice(1) });
  assert.deepEqual(states(), ["fresh"]);
  up.receive({ type: "error", error, topics: requested.slice(0, 1) });
  up.receive({ type: "pong", market_checkpoint: 1 });
  assert.deepEqual(states(), ["fresh", "stale"]);
  for (let i = 2; i <= 3; i++) {
    t.mock.timers.tick(MARKET_STREAM_BUDGET.heartbeatMs);
    sockets[0]!.receive({ type: "pong" });
    up.receive({ type: "pong", market_checkpoint: i });
    assert.equal(states().at(-1), i === 2 ? "stale" : "fresh");
  }
  assert.equal(topics(up, "subscribe").length, 2 * requested.length);
  tab.sub.stop();
});
