import assert from "node:assert/strict";
import test from "node:test";
import { MarketStreamRelay } from "./stream-relay.ts";
import type { RelaySocket } from "./stream-relay.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";

const fingerprint = "a".repeat(64);
const POOL = `cetus:0x${"1".repeat(64)}`;
const OTHER = `cetus:0x${"2".repeat(64)}`;
const provenance = (checkpoint: number) => ({
  network: "mainnet", deployment_fingerprint: fingerprint, checkpoint,
  timestamp_ms: checkpoint * 1_000, observed_ms: checkpoint * 1_000, lag_ms: 0,
});
const envelope = (checkpoint: number, cursor: string) => ({ checkpoint, timestamp_ms: checkpoint * 1_000, cursor, provenance: provenance(checkpoint) });
const snapshot = (pool: string, checkpoint: number) => ({ type: "snapshot", topic: `pool:${pool}`, ...envelope(checkpoint, `${checkpoint}:0:0:0`) });
const lifecycle = (pool: string, checkpoint: number) => ({ type: "lifecycle", pool_key: pool, ...envelope(checkpoint, `${checkpoint}:0:0:0`) });

class Socket implements RelaySocket {
  sent: Record<string, unknown>[] = [];
  closed = 0;
  onmessage: RelaySocket["onmessage"] = null;
  onclose: RelaySocket["onclose"] = null;
  onerror: RelaySocket["onerror"] = null;
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.closed++; }
  receive(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(frame) } as Parameters<NonNullable<RelaySocket["onmessage"]>>[0]);
  }
  drop() { this.onclose?.({} as Parameters<NonNullable<RelaySocket["onclose"]>>[0]); }
}

function harness() {
  const sockets: Socket[] = [];
  const relay = new MarketStreamRelay(() => {
    const socket = new Socket();
    sockets.push(socket);
    return socket;
  }, { network: "mainnet", deployment: fingerprint });
  const join = (query: string, options?: Parameters<MarketStreamRelay["subscribe"]>[2]) => {
    const events: { event: string; data: Record<string, unknown>; id?: string }[] = [];
    const client = { events, closed: false, stop: () => {} };
    const subscription = relay.subscribe(new Request(`https://frontend.test/api/launchpad/market/stream?${query}`), {
      send: (chunk) => {
        const text = new TextDecoder().decode(chunk);
        events.push({ event: text.match(/^event: (.+)$/m)![1]!, data: JSON.parse(text.match(/^data: (.+)$/m)![1]!), id: text.match(/^id: (.+)$/m)?.[1] });
        return true;
      },
      close: () => { client.closed = true; },
    }, options);
    if (!(subscription instanceof Response)) client.stop = subscription.stop;
    return client;
  };
  const hello = (socket: Socket) => {
    socket.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
    socket.receive({ type: "pong" });
  };
  return { relay, sockets, join, hello };
}

const devHealth = { coin: `0x${"44".repeat(32)}::meme::MEME`, checkpoint: 3,
  dev_bps: "400", dev_sold: true, dev_bought_bps: "12000", dev_sold_meme_bps: "11600" };

const healthSnapshot = (checkpoint: number, dev_health: unknown) => ({
  ...snapshot(POOL, checkpoint), summary: { pool_key: POOL, coin: devHealth.coin }, dev_health,
});

test("a quiet pool fences early and late joins with the same projected dev totals, without a stats event", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const first = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(healthSnapshot(10, { ...devHealth, private_field: "omit" }));
  for (const browser of [first, join(`pool=${POOL}`)]) {
    const fence = browser.events.find(({ event, data }) => event === "status" && data.state === "live");
    assert.ok(fence);
    assert.deepEqual(fence.data.dev_health, devHealth);
    assert.equal(fence.data.checkpoint, 10);
    assert.equal(browser.events.some(({ event }) => event === "stats"), false);
  }
  sockets[0]!.receive(lifecycle(POOL, 11));
  const later = join(`pool=${POOL}`);
  assert.equal(later.events.find(({ data }) => data.state === "live")?.data.dev_health, undefined,
    "a later market event cannot re-date the original totals");
});

test("legacy, malformed and future dev totals leave a usable pool fence", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const client = join(`pool=${POOL}`);
  hello(sockets[0]!);
  for (const [index, dev_health] of [undefined, null, { ...devHealth, checkpoint: 100 },
    { ...devHealth, dev_bps: "10001" }, { ...devHealth, dev_bought_bps: "-1" },
    { ...devHealth, dev_sold_meme_bps: "9".repeat(81) }, { ...devHealth, coin: "other" }, { ...devHealth, dev_sold: false },
    { ...devHealth, coin: devHealth.coin + "B" }].entries()) {
    sockets[0]!.receive(healthSnapshot(10 + index, dev_health));
    const fence = client.events.at(-1)?.data;
    assert.equal(fence?.state, "live");
    assert.equal(fence.checkpoint, 10 + index);
    assert.equal("dev_health" in fence, false);
  }
});

test("resuming a quiet cursor refreshes only changed dev health, including rollout and rollback", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  for (const [before, after] of [[undefined, devHealth], [devHealth, undefined], [devHealth, devHealth],
    [devHealth, { ...devHealth, dev_bought_bps: "15000" }]] as const) {
    const { sockets, join, hello } = harness();
    const browser = join(`pool=${POOL}`);
    hello(sockets[0]!);
    sockets[0]!.receive(healthSnapshot(10, before));
    sockets[0]!.drop();
    t.mock.timers.tick(400);
    hello(sockets[1]!);
    const start = browser.events.length;
    sockets[1]!.receive({ type: "resume_complete", cursor: "10:0:0:0" });
    sockets[1]!.receive({ ...healthSnapshot(20, after), cursor: "10:0:0:0" });
    const refreshed = browser.events.slice(start).filter(({ data }) => data.state === "live");
    assert.equal(refreshed.length, before === after ? 0 : 1);
    if (before !== after) assert.deepEqual(refreshed[0]!.data.dev_health, after);
    const late = join(`pool=${POOL}`);
    assert.deepEqual(late.events.find(({ data }) => data.state === "live")?.data.dev_health, after);
  }
});

test("an upstream drop keeps browsers connected and resumes each fenced pool from its cursor", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const browser = join(`pool=${POOL}&pool=${OTHER}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(lifecycle(POOL, 11));

  sockets[0]!.drop();
  assert.equal(browser.closed, false);
  assert.equal(browser.events.some(({ event }) => event === "resync"), false);
  t.mock.timers.tick(400);
  assert.equal(sockets.length, 2, "the relay reconnects upstream by itself");
  sockets[1]!.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  const subscribes = sockets[1]!.sent.filter((op) => op.op === "subscribe");
  assert.deepEqual(subscribes[0], { op: "subscribe", topics: [`pool:${POOL}`], cursor: "11:0:0:0" }, "resumes go before the plain subscribe");
  assert.ok((subscribes[1]!.topics as string[]).includes(`pool:${OTHER}`) && !subscribes[1]!.cursor, "an unfenced pool subscribes fresh");
  sockets[1]!.receive({ type: "pong" });

  // The reader's order: replayed frames, resume_complete, then the state snapshot.
  const before = browser.events.length;
  sockets[1]!.receive({ type: "resume_complete", cursor: "20:0:0:0" });
  sockets[1]!.receive(snapshot(POOL, 20));
  assert.deepEqual(browser.events.slice(before), [], "an unchanged pool keeps its fence: no refetch");
  const sent = sockets[1]!.sent.length;
  sockets[1]!.receive({ type: "pong" });
  t.mock.timers.tick(7_000);
  sockets[1]!.receive({ type: "pong" });
  t.mock.timers.tick(4_000);
  assert.equal(browser.events.some(({ data }) => data.state === "recovering" && data.pool_key === POOL), false, "a finished resume clears its deadline");
  assert.equal(sockets[1]!.sent.slice(sent).some(({ topics }) => (topics as string[] | undefined)?.includes(`pool:${POOL}`)), false);
});

test("a pool that changed while upstream was away gets one new fence after its resume", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const browser = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  const before = browser.events.length;
  sockets[1]!.receive({ ...lifecycle(POOL, 12), replayed: true });
  sockets[1]!.receive({ type: "resume_complete", cursor: "12:0:0:0" });
  sockets[1]!.receive(snapshot(POOL, 13));
  sockets[1]!.receive(lifecycle(POOL, 14));
  assert.deepEqual(browser.events.slice(before).map(({ event, data, id }) => [event, data.cursor ?? id]), [
    ["status", "13:0:0:0"],
    ["market", "14:0:0:0"],
  ], "replayed frames lack state: the snapshot's fence replaces them");
});

test("a resume the reader cannot fill starts its pools over from snapshots, and their browsers stay", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const onPool = join(`pool=${POOL}`);
  const onOther = join(`pool=${OTHER}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(snapshot(OTHER, 10));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  const sent = sockets[1]!.sent.length;
  sockets[1]!.receive({ type: "resync_required", reason: "too_old" });
  t.mock.timers.tick(0);
  assert.deepEqual(onPool.events.at(-1)?.data, { state: "recovering", pool_key: POOL });
  assert.deepEqual(onOther.events.at(-1)?.data, { state: "recovering", pool_key: OTHER });
  assert.deepEqual(sockets[1]!.sent.slice(sent).filter(({ op }) => op !== "ping"), [
    { op: "subscribe", topics: [`pool:${POOL}`, `pool:${OTHER}`] },
  ], "one fresh subscribe, with no cursor");
  sockets[1]!.receive(snapshot(POOL, 20));
  assert.deepEqual(onPool.events.at(-1)?.data.cursor, "20:0:0:0", "a new fence; the browser refetches history");
  assert.equal(onPool.closed || onOther.closed, false);
  assert.equal(sockets[1]!.closed, 0, "too_old answers one resume; the upstream stays open");
  sockets[1]!.receive(snapshot(OTHER, 20));
  sockets[1]!.receive(lifecycle(POOL, 21));
  sockets[1]!.receive(lifecycle(POOL, 22));
  sockets[1]!.drop();
  while (sockets.length < 3) t.mock.timers.tick(100);
  hello(sockets[2]!);
  assert.equal(sockets[2]!.sent.find(({ topics }) => (topics as string[] | undefined)?.includes(`pool:${OTHER}`))?.cursor, "21:0:0:0", "the refused resume owes nothing");
});

test("a quiet pool resumes from the last position before the newest, where its own frame may be missing", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const onPool = join(`pool=${POOL}`);
  const onOther = join(`pool=${OTHER}`);
  hello(sockets[0]!);
  sockets[0]!.drop(); // before it answered anything
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  sockets[1]!.receive(snapshot(POOL, 10));
  sockets[1]!.receive(snapshot(OTHER, 10));
  sockets[1]!.receive(lifecycle(POOL, 11));
  sockets[1]!.receive(lifecycle(POOL, 12));
  // The other pool also has a frame at 12, which never arrives.
  sockets[1]!.drop();
  t.mock.timers.tick(800);
  hello(sockets[2]!);
  assert.deepEqual(sockets[2]!.sent.filter(({ cursor }) => cursor), [
    { op: "subscribe", topics: [`pool:${POOL}`], cursor: "12:0:0:0" },
    { op: "subscribe", topics: [`pool:${OTHER}`], cursor: "11:0:0:0" },
  ]);
  const fences = (browser: typeof onPool, from: number) => browser.events.slice(from).filter(({ data }) => data.state === "live").map(({ data }) => data.cursor);
  const from = [onPool.events.length, onOther.events.length] as const;
  sockets[2]!.receive({ type: "resume_complete", cursor: null });
  sockets[2]!.receive(snapshot(POOL, 12));
  sockets[2]!.receive({ ...lifecycle(OTHER, 12), replayed: true });
  sockets[2]!.receive({ type: "resume_complete", cursor: "12:0:0:0" });
  sockets[2]!.receive(snapshot(OTHER, 12));
  assert.deepEqual(fences(onPool, from[0]), [], "it had its frame at 12 already");
  assert.deepEqual(fences(onOther, from[1]), ["12:0:0:0"], "it missed its frame at 12");
});

test("an error that names a resume's pools answers that resume, and the next refusal the next one", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  join(`pool=${POOL}`);
  const onOther = join(`pool=${OTHER}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(OTHER, 10));
  sockets[0]!.receive(snapshot(POOL, 11));
  sockets[0]!.receive(lifecycle(POOL, 12));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  const sent = sockets[1]!.sent.length;
  sockets[1]!.receive({ type: "error", topics: [`pool:${POOL}`], error: { code: "not_ready", message: "busy" } });
  assert.equal(onOther.events.at(-1)?.data.state, "fresh", "its resume is still pending");
  sockets[1]!.receive({ type: "resync_required", reason: "too_old" });
  assert.deepEqual(onOther.events.at(-1)?.data, { state: "recovering", pool_key: OTHER });
  assert.deepEqual(sockets[1]!.sent.slice(sent).map(({ topics }) => topics), [[`pool:${POOL}`], [`pool:${OTHER}`]]);
});

test("a pool whose resume never ended resumes from the same position after the next drop", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  join(`pool=${POOL}`);
  join(`pool=${OTHER}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(snapshot(OTHER, 10));
  sockets[0]!.receive(lifecycle(POOL, 11));
  sockets[0]!.receive(lifecycle(POOL, 12));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  // The second answer breaks off before its end.
  sockets[1]!.receive({ type: "resume_complete", cursor: null });
  sockets[1]!.receive(snapshot(POOL, 14));
  sockets[1]!.receive(lifecycle(POOL, 15));
  sockets[1]!.receive({ ...lifecycle(OTHER, 13), replayed: true });
  sockets[1]!.drop();
  while (sockets.length < 3) t.mock.timers.tick(100);
  hello(sockets[2]!);
  assert.deepEqual(sockets[2]!.sent.filter(({ cursor }) => cursor).map(({ topics, cursor }) => [topics, cursor]), [
    [[`pool:${POOL}`], "15:0:0:0"],
    [[`pool:${OTHER}`], "11:0:0:0"],
  ]);
});

test("a gateway full of pools resumes them all in a few operations, and gives each its time in the queue", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const pools = Array.from({ length: 121 }, (_, index) => `cetus:0x${index.toString(16).padStart(64, "0")}`);
  const fresh = pools.pop()!;
  const browsers = Array.from({ length: 5 }, (_, tab) => join(pools.slice(24 * tab, 24 * tab + 24).map((pool) => `pool=${pool}`).join("&")));
  hello(sockets[0]!);
  for (const pool of pools) sockets[0]!.receive(snapshot(pool, 10));
  sockets[0]!.drop();
  browsers.push(join(`pool=${fresh}`));
  t.mock.timers.tick(400);
  sockets[1]!.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  const subscribes = sockets[1]!.sent.filter(({ op }) => op === "subscribe").map(({ topics }) => topics as string[]);
  assert.equal(subscribes.length, 4);
  assert.deepEqual(subscribes.slice(0, 3).flat(), pools.map((pool) => `pool:${pool}`));
  assert.deepEqual(subscribes[3], ["activity", `pool:${fresh}`]);
  assert.ok(sockets[1]!.sent.every((operation) => JSON.stringify(operation).length <= 4_096), "the reader's operation limit");
  // The reader answers in order, 9 s each, and the pong last. No pool is late, and no browser hears 9 s of silence.
  for (const [index, topics] of subscribes.entries()) {
    const from = browsers.map(({ events }) => events.length);
    for (let second = 0; second < 9; second++) {
      t.mock.timers.tick(1_000);
      sockets[1]!.receive({ ...lifecycle(topics.at(-1)!.slice(5), 9), replayed: true });
    }
    assert.ok(browsers.every(({ events }, tab) => events.slice(from[tab]).some(({ event }) => event === "heartbeat")), `answer ${index + 1}`);
    if (index < 3) sockets[1]!.receive({ type: "resume_complete", cursor: null });
    for (const topic of topics) if (topic !== "activity") sockets[1]!.receive(snapshot(topic.slice(5), 10));
  }
  assert.equal(browsers.some(({ events }) => events.some(({ data }) => data.state === "recovering" && data.pool_key)), false);
  assert.equal(browsers.at(-1)!.events.at(-1)?.data.cursor, "10:0:0:0");
});

test("pools that join together each get their operation's own time in the reader's queue", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join } = harness();
  const pools = Array.from({ length: 120 }, (_, index) => `cetus:0x${index.toString(16).padStart(64, "0")}`);
  const browsers = Array.from({ length: 5 }, (_, tab) => join(pools.slice(24 * tab, 24 * tab + 24).map((pool) => `pool=${pool}`).join("&")));
  sockets[0]!.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  const subscribes = sockets[0]!.sent.filter(({ op }) => op === "subscribe").map(({ topics }) => topics as string[]);
  assert.equal(subscribes.length, 3);
  for (const topics of subscribes) {
    for (let half = 0; half < 2; half++) {
      t.mock.timers.tick(4_000);
      sockets[0]!.receive({ type: "snapshot_unavailable" }); // about no topic: only a sign of life
    }
    for (const topic of topics) if (topic !== "activity") sockets[0]!.receive(snapshot(topic.slice(5), 10));
  }
  assert.equal(browsers.some(({ events }) => events.some(({ data }) => data.state === "recovering")), false);
});

test("a pool left and joined again before its answer resumes from its own position", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  join(`pool=${POOL}`);
  const left = join(`pool=${OTHER}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(snapshot(OTHER, 10));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  sockets[1]!.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  left.stop();
  join(`pool=${OTHER}`);
  sockets[1]!.receive({ type: "resume_complete", cursor: null });
  sockets[1]!.receive(snapshot(POOL, 10));
  sockets[1]!.receive(snapshot(OTHER, 10));
  // The reader takes the leave here, and the other pool's frame at 11 goes to nobody.
  sockets[1]!.receive(lifecycle(POOL, 12));
  sockets[1]!.receive(lifecycle(POOL, 13));
  sockets[1]!.drop();
  while (sockets.length < 3) t.mock.timers.tick(100);
  hello(sockets[2]!);
  assert.deepEqual(sockets[2]!.sent.filter(({ cursor }) => cursor).map(({ topics, cursor }) => [topics, cursor]), [
    [[`pool:${POOL}`], "13:0:0:0"],
    [[`pool:${OTHER}`], "10:0:0:0"],
  ]);
});

test("a position from an earlier upstream is not taken for one a slower reader has sent", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const first = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(lifecycle(POOL, 11));
  sockets[0]!.receive(lifecycle(POOL, 12));
  first.stop();
  join(`pool=${OTHER}`);
  hello(sockets[1]!);
  sockets[1]!.receive(snapshot(OTHER, 9));
  sockets[1]!.drop();
  t.mock.timers.tick(400);
  hello(sockets[2]!);
  assert.deepEqual(sockets[2]!.sent.find(({ cursor }) => cursor), { op: "subscribe", topics: [`pool:${OTHER}`], cursor: "9:0:0:0" });
});

test("an opening bid placed while upstream was away reaches the pool's browsers", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const browser = join(`pool=${POOL}`);
  hello(sockets[0]!);
  const round = (bidder_count: number) => ({ duration_ms: "60000", starts_at_ms: "1000", ends_at_ms: "61000", total_committed_quote: "5", bidder_count, settlement: null, delivered_count: 0, undelivered_count: bidder_count, state: "open" });
  const back = (socket: Socket, checkpoint: number, bids: number) => {
    const from = browser.events.length;
    hello(socket);
    socket.receive({ type: "resume_complete", cursor: null });
    socket.receive({ ...snapshot(POOL, 11), checkpoint, timestamp_ms: checkpoint * 1_000, provenance: provenance(checkpoint), summary: { pool_key: POOL, opening_round: round(bids) } });
    return browser.events.slice(from).filter(({ data }) => data.pool_key).map(({ data }) => data.opening_round);
  };
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive({ type: "opening_round", pool_key: POOL, ...envelope(11, "11:0:0:0"), opening_round: round(1) });
  assert.deepEqual(join(`pool=${POOL}`).events.at(-1)?.data.opening_round, round(1));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  assert.deepEqual(back(sockets[1]!, 12, 1), [], "no new bid, no refetch");
  sockets[1]!.drop();
  while (sockets.length < 3) t.mock.timers.tick(100);
  assert.deepEqual(back(sockets[2]!, 13, 2), [round(2)]);
});

test("an upstream that is still answering is not taken for silent, and each word from it is worth one heartbeat", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join } = harness();
  const browser = join(`pool=${POOL}`);
  const beats = () => browser.events.filter(({ event }) => event === "heartbeat").length;
  sockets[0]!.receive({ type: "hello", protocol: 1, provenance: provenance(1) }); // a ping goes out; the pong waits behind a long answer
  for (let second = 1; second <= 12; second++) {
    t.mock.timers.tick(1_000);
    sockets[0]!.receive(lifecycle(POOL, 10 + second));
  }
  assert.equal(sockets[0]!.closed, 0);
  const last = beats();
  t.mock.timers.tick(4_000);
  const from = beats();
  assert.equal(from, last + 1, "for the word since the last one");
  t.mock.timers.tick(3_900);
  sockets[0]!.receive(lifecycle(POOL, 23));
  t.mock.timers.tick(100);
  assert.equal(beats(), from + 1);
  t.mock.timers.tick(7_800);
  assert.equal(beats(), from + 1, "no word, no heartbeat");
  sockets[0]!.receive(lifecycle(POOL, 24));
  assert.equal(beats(), from + 2, "at once: browsers give up after 9 s");
  t.mock.timers.tick(200);
  t.mock.timers.tick(7_800);
  assert.equal(sockets[0]!.closed, 1, "8 s without a word is silence");
});

test("a browser that reconnects inside the ring gets a resumed fence and only the frames it missed", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  for (const checkpoint of [11, 12, 13]) sockets[0]!.receive(lifecycle(POOL, checkpoint));

  const resumed = join(`pool=${POOL}`, { resume: new Map([[POOL, "11:0:0:0"]]) });
  assert.deepEqual(resumed.events.map(({ event, data, id }) => event === "status" ? [event, data.state, data.cursor, data.resumed, data.replay_through] : [event, id]), [
    ["status", "connecting", undefined, undefined, undefined],
    ["status", "live", "11:0:0:0", true, "13:0:0:0"],
    ["market", "12:0:0:0"],
    ["market", "13:0:0:0"],
  ]);

  const current = join(`pool=${POOL}`, { resume: new Map([[POOL, "13:0:0:0"]]) });
  assert.equal(current.events.at(-1)?.data.replay_through, "13:0:0:0", "an empty replay stops at its starting cursor");
  sockets[0]!.receive(lifecycle(POOL, 14));
  assert.equal(resumed.events.at(-1)?.id, "14:0:0:0", "a subsequent live frame is after the replay range");

  const stale = join(`pool=${POOL}`, { resume: new Map([[POOL, "9:0:0:0"]]) });
  assert.deepEqual(stale.events.at(-1)?.data.resumed, undefined, "a cursor before the ring gets a normal fence");
});

// This fails if one open replays every pool's ring in full: 24 busy pools overrun the socket's queue.
test("a 24-pool resume after many trades replays within the open's budget and fences the rest", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const pools = Array.from({ length: MARKET_STREAM_BUDGET.maxPoolsPerClient }, (_, index) => `cetus:0x${(index + 1).toString(16).padStart(64, "0")}`);
  join(pools.map((pool) => `pool=${pool}`).join("&"));
  hello(sockets[0]!);
  for (const pool of pools) sockets[0]!.receive(snapshot(pool, 10));
  for (let checkpoint = 11; checkpoint < 21; checkpoint++) for (const pool of pools) sockets[0]!.receive(lifecycle(pool, checkpoint));

  let bytes = 0;
  const resumed = join(pools.map((pool) => `pool=${pool}`).join("&"), { resume: new Map(pools.map((pool) => [pool, "10:0:0:0"])) });
  for (const { data } of resumed.events) bytes += JSON.stringify(data).length;
  const replays = resumed.events.filter(({ data }) => data.resumed === true).length;
  assert.ok(replays > 0 && replays < pools.length, `some pools replay, the rest are fenced (${replays})`);
  assert.equal(resumed.events.filter(({ event, data }) => event === "status" && data.state === "live").length, pools.length, "every pool gets a fence");
  assert.ok(bytes < MARKET_STREAM_BUDGET.queueBytesPerClient, `the open sends ${bytes} bytes, under the queue`);
});

// This fails if the relay's strict frame check drops frames carrying engine hops, or delivers them without relay_ms.
test("a frame with engine hops reaches the browser with relay_ms added", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { sockets, join, hello } = harness();
  const browser = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  const frame = lifecycle(POOL, 11);
  sockets[0]!.receive({ ...frame, provenance: { ...frame.provenance, hops: { arrived_ms: 11_000, picked_ms: 11_001 } } });
  const market = browser.events.filter(({ event }) => event === "market").at(-1)!;
  const hops = (market.data.provenance as { hops: Record<string, number> }).hops;
  assert.equal(hops.arrived_ms, 11_000);
  assert.equal(typeof hops.relay_ms, "number");
});

// This fails if coin stats enter the cursor order or the resume ring, or if a stale one replaces a newer one.
test("coin stats are state: latest wins, sent after each fence and to joiners, never replayed", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { sockets, join, hello } = harness();
  const first = join(`pool=${POOL}`);
  hello(sockets[0]!);
  const stats = (checkpoint: number, holders: number) => ({ type: "coin_stats", coin: `0x${"4".repeat(64)}::meme::MEME`, pool_key: POOL, holders, ...envelope(checkpoint, `${checkpoint}:0:0:0`) });
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(stats(10, 1));
  sockets[0]!.receive(lifecycle(POOL, 12));
  sockets[0]!.receive(stats(11, 2)); // Behind the trade cursor, still delivered: it is not log.
  sockets[0]!.receive(stats(8, 0)); // Older than the stored one: dropped.
  const delivered = first.events.filter(({ event }) => event === "stats");
  assert.deepEqual(delivered.map(({ data, id }) => [data.holders, id]), [[1, undefined], [2, undefined]]);
  const late = join(`pool=${POOL}`, { resume: new Map([[POOL, "10:0:0:0"]]) });
  assert.deepEqual(late.events.filter(({ event }) => event === "stats").map(({ data }) => data.holders), [2]);
  assert.equal(late.events.filter(({ event }) => event === "market").length, 1, "the ring replays the lifecycle only");
});

// This fails if stats that arrive while a pool resumes are lost when the resume finds no change.
test("coin stats held during an unchanged resume reach connected browsers once it ends", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const browser = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(lifecycle(POOL, 11));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  sockets[1]!.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
  sockets[1]!.receive({ type: "pong" });
  const before = browser.events.length;
  const stats = { type: "coin_stats", coin: `0x${"4".repeat(64)}::meme::MEME`, pool_key: POOL, holders: 250, ...envelope(15, "15:0:0:0") };
  sockets[1]!.receive(stats);
  assert.deepEqual(browser.events.slice(before), [], "held while resuming");
  sockets[1]!.receive({ type: "resume_complete", cursor: "20:0:0:0" });
  sockets[1]!.receive(snapshot(POOL, 20));
  assert.deepEqual(browser.events.slice(before).map(({ event, data }) => [event, data.holders]), [["stats", 250]], "no new fence, only the held stats");
});

const coinStats = (checkpoint: number, holders: number) =>
  ({ type: "coin_stats", coin: devHealth.coin, pool_key: POOL, holders, ...envelope(checkpoint, `${checkpoint}:0:0:0`) });
const holdersSent = (browser: { events: readonly { event: string; data: Record<string, unknown> }[] }) =>
  browser.events.filter(({ event }) => event === "stats").map(({ data }) => data.holders);

// The reader never replays stats. This fails if stats from before a lost upstream are sent again although a newer one
// was missed, or if a coin where nothing happened has none for the next browser.
test("coin stats from before a lost upstream stay only while nothing newer was missed", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const at = (trades: readonly number[], holders: number | null) =>
    ({ ...snapshot(POOL, 1000), trades: trades.map((checkpoint) => tradeRow(POOL, checkpoint)), summary: holders === null ? null : { holders } });
  const cases: [string, { log?: boolean; refused?: boolean }, ReturnType<typeof snapshot>, boolean][] = [
    ["nothing changed", {}, snapshot(POOL, 1000), true],
    ["nothing changed, with a summary", {}, at([11], 1), true],
    ["another holder count", {}, at([11], 2), false],
    ["the last trade's stats never came", {}, at([12], null), false],
    ["a change without a tape", { log: true }, snapshot(POOL, 1000), false],
    ["a change without a trade", { log: true }, at([11], 1), true],
    ["a new fence without a tape", { refused: true }, snapshot(POOL, 1000), false],
    ["a new fence, no later trade", { refused: true }, at([11], 1), true],
    ["a new fence after a trade", { refused: true }, at([900, 11], 1), false],
  ];
  for (const [name, { log, refused }, answer, kept] of cases) {
    const { sockets, join, hello } = harness();
    const browser = join(`pool=${POOL}`);
    hello(sockets[0]!);
    sockets[0]!.receive(snapshot(POOL, 10));
    sockets[0]!.receive(lifecycle(POOL, 11));
    sockets[0]!.receive(coinStats(11, 1));
    assert.deepEqual(holdersSent(browser), [1], name);
    sockets[0]!.drop();
    const during = join(`pool=${POOL}`);
    assert.deepEqual(holdersSent(during), [1], `${name}: the last ones serve until the answer`);
    t.mock.timers.tick(400);
    hello(sockets[1]!);
    if (refused) {
      // The reader no longer holds what the resume asks for: the pool starts over from a new snapshot.
      sockets[1]!.receive({ type: "resync_required", reason: "too_old" });
      t.mock.timers.tick(6_000);
    } else {
      if (log) sockets[1]!.receive(lifecycle(POOL, 900));
      sockets[1]!.receive({ type: "resume_complete", cursor: "1000:0:0:0" });
    }
    sockets.at(-1)!.receive(answer);
    if (!kept) assert.deepEqual(holdersSent(browser), [1], `${name}: the old stats stay behind the snapshot`);
    const late = join(`pool=${POOL}`);
    assert.deepEqual(holdersSent(late), kept ? [1] : [], name);
    sockets.at(-1)!.receive(coinStats(9, 0)); // From a reader further behind than the last one.
    sockets.at(-1)!.receive(coinStats(1001, 2));
    assert.deepEqual(holdersSent(late), kept ? [1, 2] : [2], name);
    for (const client of [browser, during, late]) client.stop();
  }
});

// This fails if one pool's new fence keeps the stats it had: the connection stays, only that pool starts over.
test("coin stats from before one pool's own failure are not sent again after a trade", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const browser = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(coinStats(11, 1));
  sockets[0]!.receive({ type: "snapshot_unavailable", topic: `pool:${POOL}`, reason: "unavailable" });
  t.mock.timers.tick(6_000);
  sockets[0]!.receive(coinStats(12, 2));
  sockets[0]!.receive({ ...snapshot(POOL, 20), trades: [tradeRow(POOL, 19)] });
  assert.equal(sockets.length, 1);
  assert.deepEqual(holdersSent(browser), [1]);
  assert.deepEqual(holdersSent(join(`pool=${POOL}`)), []);
  sockets[0]!.receive(coinStats(20, 3));
  assert.deepEqual(holdersSent(browser), [1, 3]);
});

// This fails if stats that a left subscription still had on their way pass for the new subscription's.
test("coin stats of a left subscription never reach the browser that comes straight back", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  join(`pool=${OTHER}`);
  const left = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(OTHER, 10));
  sockets[0]!.receive(snapshot(POOL, 10));
  left.stop();
  join(`pool=${POOL}`).stop();
  const back = join(`pool=${POOL}`);
  sockets[0]!.receive(coinStats(12, 1));
  sockets[0]!.receive(snapshot(POOL, 15)); // Answers the visit in between.
  sockets[0]!.receive(coinStats(16, 2));
  sockets[0]!.receive(snapshot(POOL, 20));
  assert.deepEqual(holdersSent(back), []);
  assert.deepEqual(holdersSent(join(`pool=${POOL}`)), []);
  sockets[0]!.receive(coinStats(21, 3));
  assert.deepEqual(holdersSent(back), [3]);
});

const tradeRow = (pool: string, checkpoint: number) => ({
  cursor: `${checkpoint}:1:1:0`, checkpoint, timestamp_ms: checkpoint * 1_000, pool_key: pool,
  side: "buy", kind: "buy", price: "0.000001", quote_amount: "100", meme_amount: "123", volume_usd: "1.25",
});
const trade = (pool: string, checkpoint: number) => ({ type: "trade", ...envelope(checkpoint, `${checkpoint}:1:1:0`), trade: tradeRow(pool, checkpoint) });
/** A snapshot whose cursor is `cursor` (the reader's last message) and whose recent trades are `trades`, newest first. */
const snapshotAt = (pool: string, checkpoint: number, cursor: string, trades: number[]) =>
  ({ type: "snapshot", topic: `pool:${pool}`, ...envelope(checkpoint, cursor), trades: trades.map((cp) => tradeRow(pool, cp)) });
const lastStatus = (client: { events: { event: string; data: Record<string, unknown> }[] }) =>
  client.events.filter(({ event }) => event === "status").at(-1)?.data;

test("a stage change replayed while upstream was away is never skipped by a tape", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  const browser = join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(trade(POOL, 11));
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  const before = browser.events.length;
  sockets[1]!.receive({ ...lifecycle(POOL, 12), replayed: true });
  sockets[1]!.receive({ ...trade(POOL, 13), replayed: true });
  sockets[1]!.receive({ type: "resume_complete", cursor: "13:1:1:0" });
  sockets[1]!.receive(snapshotAt(POOL, 13, "13:1:1:0", [13, 11]));
  const after = browser.events.slice(before);
  assert.equal(after.some(({ event }) => event === "tape"), false, "the tape would skip the lifecycle at 12");
  assert.deepEqual([lastStatus(browser)?.cursor, lastStatus(browser)?.tape_resumed], ["13:1:1:0", undefined]);
});

test("a browser waiting on an upstream resume gets a plain fence past a stage change it missed", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  join(`pool=${POOL}`);
  hello(sockets[0]!);
  sockets[0]!.receive(snapshot(POOL, 10));
  sockets[0]!.receive(trade(POOL, 11));
  sockets[0]!.receive(lifecycle(POOL, 12));
  sockets[0]!.drop();
  // Opens while the relay resumes upstream: it waits for the pool's next fence.
  const waiting = join(`pool=${POOL}`, { resume: new Map([[POOL, "11:1:1:0"]]) });
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  sockets[1]!.receive({ ...trade(POOL, 13), replayed: true });
  sockets[1]!.receive({ type: "resume_complete", cursor: "13:1:1:0" });
  sockets[1]!.receive(snapshotAt(POOL, 13, "13:1:1:0", [13, 11]));
  assert.equal(waiting.events.some(({ event }) => event === "tape"), false, "the tape would skip the lifecycle at 12");
  assert.deepEqual([lastStatus(waiting)?.cursor, lastStatus(waiting)?.tape_resumed], ["13:1:1:0", undefined]);
});

test("a snapshot cursor past the pool's newest trade still tape-resumes a cursor at that trade", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { sockets, join, hello } = harness();
  // A snapshot's cursor is the reader's newest message on any pool, so it is usually past this pool's trades.
  const browser = join(`pool=${POOL}`, { resume: new Map([[POOL, "11:1:1:0"]]) });
  hello(sockets[0]!);
  sockets[0]!.receive(snapshotAt(POOL, 12, "12:5:0:0", [11, 10]));
  assert.deepEqual([lastStatus(browser)?.cursor, lastStatus(browser)?.tape_resumed], ["12:5:0:0", true], "the first fence resumes by tape");
  sockets[0]!.drop();
  t.mock.timers.tick(400);
  hello(sockets[1]!);
  const before = browser.events.length;
  // A replayed candle close changes no stage: the chart re-reads history at the fence anyway.
  sockets[1]!.receive({ type: "candle_closed", pool_key: POOL, interval: "1s", ...envelope(13, "13:2:0:0"), replayed: true });
  sockets[1]!.receive({ type: "resume_complete", cursor: "13:2:0:0" });
  sockets[1]!.receive(snapshotAt(POOL, 14, "14:5:0:0", [11, 10]));
  const refence = browser.events.slice(before).filter(({ event }) => event === "status").at(-1)?.data;
  assert.deepEqual([refence?.cursor, refence?.tape_resumed], ["14:5:0:0", true], "the re-fence after a drop resumes by tape");
});
