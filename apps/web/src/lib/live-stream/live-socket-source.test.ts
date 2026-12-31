import assert from "node:assert/strict";
import test from "node:test";

import { browserConnectivity } from "./connectivity.ts";
import {
  LIVE_BACKOFF_MS,
  LIVE_OFF_MS,
  LIVE_PROTOCOL,
  fetchLiveTicket,
  prepareLiveTicket,
  liveMarketSource,
  liveSourceState,
  type LiveGrant,
  type LiveSocketLike,
} from "./live-socket-source.ts";

const network = { onLine: true };
Object.defineProperty(globalThis, "window", { value: Object.assign(new EventTarget(), { navigator: network }), configurable: true });

const PATH = "/api/launchpad/market/stream?activity=true&pool=p";
const GRANT: LiveGrant = { url: "wss://live.blast.test/v1/socket", ticket: "t" };

function harness(tickets: () => Promise<LiveGrant | null>, throwOnOpen = false, random = () => 0.5, online = () => true) {
  let now = 1_000;
  const sockets: (LiveSocketLike & { url: string; protocols: string[]; closed: boolean; sent: string[] })[] = [];
  const timers: { run: () => void; ms: number }[] = [];
  const deps = {
    fetchTicket: tickets,
    openSocket: (url: string, protocols: string[]) => {
      if (throwOnOpen) throw new SyntaxError("bad protocol");
      const socket = { url, protocols, closed: false, sent: [] as string[], onmessage: null, onclose: null, close() { this.closed = true; }, send(text: string) { if (this.closed) return false; this.sent.push(text); return true; } };
      sockets.push(socket);
      return socket;
    },
    schedule: (run: () => void, ms: number) => {
      timers.push({ run, ms });
      return () => {};
    },
    now: () => now,
    online,
    random,
  };
  const state = liveSourceState();
  const open = (path = PATH) => {
    const events: [string, string | undefined][] = [];
    const source = liveMarketSource(path, state, deps);
    for (const type of ["status", "market", "prices", "error", "refused"]) source.addEventListener(type, ({ data }) => events.push([type, data]));
    return { source, events };
  };
  return { open, sockets, timers, state, advance: (ms: number) => { now += ms; } };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

// This fails if a `set` is sent before the socket exists, or after its source closed.
test("send reaches the open socket only: false before it opens and after the source closes", async () => {
  const { open, sockets } = harness(async () => GRANT);
  const { source } = open();
  assert.equal(source.send("before"), false);
  await settle();
  assert.equal(source.send("set"), true);
  assert.deepEqual(sockets[0]!.sent, ["set"]);
  source.close();
  assert.equal(source.send("after"), false);
  assert.deepEqual(sockets[0]!.sent, ["set"]);
});

// This fails if the socket's SSE blocks reach the hub differently from the
// SSE format, or if a healthy socket ever signals an error (which drops prices).
test("a healthy socket delivers its events and only a close reports an error", async () => {
  const { open, sockets, state } = harness(async () => GRANT);
  const { events } = open();
  await settle();
  assert.equal(sockets[0]!.url, `${GRANT.url}?activity=true&pool=p`);
  assert.deepEqual(sockets[0]!.protocols, [LIVE_PROTOCOL, "blast-ticket.t"]);
  sockets[0]!.onmessage!({ data: 'event: status\ndata: {"state":"live"}\n\n' });
  sockets[0]!.onmessage!({ data: 'event: market\nid: 12:0:0:0\ndata: {"a":1}\n\n: comment\n\nevent: prices\ndata: {"p":2}\n\n' });
  assert.deepEqual(events, [["status", '{"state":"live"}'], ["market", '{"a":1}'], ["prices", '{"p":2}']]);
  sockets[0]!.onclose!({ code: 1000 });
  assert.deepEqual(events.at(-1), ["error", undefined]);
  assert.equal(state.failures, 0, "a socket that delivered is not a failure");
});

// This fails if a browser keeps asking for tickets while the socket is off,
// refused for its address, or failing, or if the tab is not told how long to wait.
test("the tab gets refused, with the wait, while the socket is off, refused, or failing", async () => {
  const refusedWith = (events: [string, string | undefined][]) => events.filter(([type]) => type === "refused").map(([, data]) => Number(data));
  // The harness's random is 0.5: long waits are stretched by a quarter.
  const OFF = LIVE_OFF_MS * 1.25;
  const BACKOFF = LIVE_BACKOFF_MS * 1.25;

  let asked = 0;
  const off = harness(async () => { asked++; return null; });
  const first = off.open();
  await settle();
  assert.deepEqual(refusedWith(first.events), [OFF], "a 204 waits the off window");
  off.advance(1_000);
  const again = off.open();
  await settle();
  assert.deepEqual(refusedWith(again.events), [OFF - 1_000]);
  off.advance(OFF - 1_000);
  assert.equal(asked, 1, "no ticket is asked for during the window");
  off.open();
  await settle();
  assert.equal(asked, 2, "the ticket is asked for again after the window");

  const refused = harness(async () => GRANT);
  refused.open();
  await settle();
  // Through Render's edge the code arrives in the last frame; the close itself says 1005.
  refused.sockets[0]!.onmessage!({ data: 'event: close\ndata: {"code":4429}\n\n' });
  refused.sockets[0]!.onclose!({ code: 1005 });
  refused.advance(1_000);
  const afterRefusal = refused.open();
  await settle();
  assert.equal(refused.sockets.length, 1, "a per-address refusal backs off at once");
  assert.deepEqual(refusedWith(afterRefusal.events), [BACKOFF - 1_000]);

  const failing = harness(async () => GRANT);
  for (let i = 0; i < 3; i++) {
    failing.open();
    await settle();
    failing.sockets.at(-1)!.onclose!({ code: 1006 });
  }
  const afterFailures = failing.open();
  await settle();
  assert.equal(failing.sockets.length, 3);
  assert.deepEqual(refusedWith(afterFailures.events), [8_000], "three silent sockets get an early probe");
  failing.advance(8_000);
  failing.open();
  await settle();
  assert.equal(failing.sockets.length, 4, "the socket is tried again after the backoff");

  // A named refusal is no first frame: three framed 4401s still back off, and the frame never reaches listeners.
  const named = harness(async () => GRANT);
  for (const told of [["error", undefined], ["error", undefined], ["refused", String(BACKOFF)]]) {
    const { events } = named.open();
    await settle();
    named.sockets.at(-1)!.onmessage!({ data: 'event: close\ndata: {"code":4401}\n\n' });
    named.sockets.at(-1)!.onclose!({ code: 1005 });
    assert.deepEqual(events, [told]);
  }
  const denied = named.open();
  await settle();
  assert.equal(named.sockets.length, 3, "three named refusals before a frame");
  assert.deepEqual(refusedWith(denied.events), [BACKOFF]);

  // A hung network: the hub's hello deadline closes sockets that never spoke.
  const hung = harness(async () => GRANT);
  for (let i = 0; i < 3; i++) {
    const { source } = hung.open();
    await settle();
    source.close(true);
    hung.sockets.at(-1)!.onclose?.({ code: 1006 });
  }
  hung.open();
  await settle();
  assert.equal(hung.sockets.length, 3, "three silent sockets closed by the hub");

  // A pool change or a handover closes a socket before it spoke: that is not the network failing.
  const handover = harness(async () => GRANT);
  for (let i = 0; i < 3; i++) {
    handover.open().source.close();
    await settle();
  }
  assert.equal(handover.state.failures, 0, "closes without a deadline do not count");

  // A pong answers the tab's own clock ping: a socket that only ever pongs is still silent.
  const pongs = harness(async () => GRANT);
  for (let i = 0; i < 3; i++) {
    pongs.open();
    await settle();
    pongs.sockets.at(-1)!.onmessage!({ data: 'event: pong\ndata: {"t":1,"server_ms":2}\n\n' });
    pongs.sockets.at(-1)!.onclose!({ code: 1006 });
  }
  pongs.open();
  await settle();
  assert.equal(pongs.sockets.length, 3, "pongs alone do not prove the stream");
  // `connecting` arrives before the upstream answers: a relay with its upstream down still backs off.
  const connecting = harness(async () => GRANT);
  for (let i = 0; i < 3; i++) {
    connecting.open();
    await settle();
    connecting.sockets.at(-1)!.onmessage!({ data: 'event: status\ndata: {"state":"connecting"}\n\n' });
    connecting.sockets.at(-1)!.onclose!({ code: 1006 });
  }
  connecting.open();
  await settle();
  assert.equal(connecting.sockets.length, 3, "connecting alone does not prove the stream");

  const throwing = harness(async () => GRANT, true);
  const { events } = throwing.open();
  await settle();
  assert.deepEqual(events, [["error", undefined]], "a socket that cannot be built is an error, not silence");
  assert.equal(throwing.state.failures, 1);
});

// This fails if drained or full processes get every tab back at once.
test("after a drain close the next ticket waits a random 1–9 s", async () => {
  let asked = 0;
  const { open, sockets, timers } = harness(async () => { asked++; return GRANT; });
  open();
  await settle();
  sockets[0]!.onmessage!({ data: "event: status\ndata: {}\n\n" });
  sockets[0]!.onmessage!({ data: 'event: close\ndata: {"code":1012}\n\n' });
  sockets[0]!.onclose!({ code: 1005 });
  open();
  await settle();
  assert.equal(asked, 1);
  assert.deepEqual(timers.map(({ ms }) => ms), [5_000]);
  timers[0]!.run();
  await settle();
  assert.equal(asked, 2);
});

// This fails if tabs that failed together come back together (one stampede every 10 or 30 minutes).
test("going offline after the gateway's last frame keeps its admission or drain wait", async () => {
  for (const code of [4429, 1012, 4503]) {
    let online = true;
    let asked = 0;
    const tab = harness(async () => { asked++; return GRANT; }, false, () => 0, () => online);
    const first = tab.open();
    await settle();
    const socket = tab.sockets[0]!;
    socket.onmessage!({ data: 'event: status\ndata: {"state":"live"}\n\n' });
    socket.onmessage!({ data: `event: close\ndata: ${JSON.stringify({ code })}\n\n` });
    online = false;
    first.source.close();
    socket.onclose!({ code: 1005 });
    online = true;
    const next = tab.open();
    await settle();
    assert.equal(asked, 1, `the already-received ${code} still delays admission`);
    if (code === 4429) assert.deepEqual(next.events, [["refused", String(LIVE_BACKOFF_MS)]]);
    else assert.deepEqual(tab.timers.map(({ ms }) => ms), [1_000]);
  }
});

test("a dropped ticket while offline leaves the shared admission budget available", async () => {
  let online = true;
  let attempts = 0;
  const grants: ((grant: LiveGrant | null) => void)[] = [];
  const failures: (() => void)[] = [];
  const tab = harness(() => {
    attempts++;
    return new Promise<LiveGrant | null>((resolve, reject) => {
      grants.push(resolve);
      failures.push(() => reject(new TypeError("offline")));
    });
  }, false, () => 0, () => online);

  for (let i = 0; i < 3; i++) {
    online = true;
    const pending = tab.open();
    online = false;
    failures[i]!();
    await settle();
    assert.deepEqual(pending.events, [["error", undefined]]);
    pending.source.close();
  }
  const offline = tab.open();
  await settle();
  assert.deepEqual(offline.events, [["error", undefined]]);
  assert.equal(attempts, 3, "known offline sources never request a ticket");
  offline.source.close();

  online = true;
  const superseded = tab.open();
  superseded.source.close();
  const resumed = tab.open();
  grants[3]!(GRANT);
  grants[4]!(GRANT);
  await settle();
  assert.equal(tab.sockets.length, 1, "only the current grant opens a socket");
  assert.equal(resumed.source.send("set"), true);
  assert.equal(tab.state.offUntil, 0);
});

test("two tabs refused at the same moment wait different times", async () => {
  const waits: number[] = [];
  for (const random of [() => 0.1, () => 0.9]) {
    const tab = harness(async () => null, false, random);
    const { events } = tab.open();
    await settle();
    waits.push(Number(events.find(([type]) => type === "refused")![1]));
  }
  assert.notEqual(waits[0], waits[1]);
  for (const wait of waits) assert.ok(wait >= LIVE_OFF_MS && wait <= LIVE_OFF_MS * 1.5, String(wait));
});

// This fails if a ticket request that never answers holds the tab forever instead of counting as a failure.
test("a ticket that does not answer in time is a failure toward the backoff", async (t) => {
  t.mock.method(globalThis, "fetch", (_path: string, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
  }));
  await assert.rejects(fetchLiveTicket(5), { name: "TimeoutError" });
  // A timeout is a throw, which the source counts.
  const throwing = harness(async () => { throw new DOMException("timed out", "TimeoutError"); });
  for (const told of ["error", "error", "refused"]) {
    const { events } = throwing.open();
    await settle();
    assert.deepEqual(events.map(([type]) => type), [told], "three timeouts back off");
  }
});

// This fails if the caller's hello deadline, firing while the ticket request still hangs, is not counted.
test("a caller's deadline during a hung ticket request is a failure toward the backoff", async () => {
  const hung = harness(() => new Promise<never>(() => {}));
  for (let i = 0; i < 3; i++) {
    const { source } = hung.open();
    await settle();
    source.close(true);
  }
  const { events } = hung.open();
  await settle();
  assert.deepEqual(events.map(([type]) => type), ["refused"], "three hung tickets back off");
  // A close the caller chose (a pool change) is not a failure.
  const changed = harness(() => new Promise<never>(() => {}));
  for (let i = 0; i < 3; i++) {
    changed.open().source.close();
    await settle();
  }
  assert.equal(changed.state.failures, 0);
});

test("transient failures allow a single earlier retry, slow down on continued failure and reset on data", async (t) => {
  // The site answers the ticket but the gateway does not: 10,000 tabs ask 400 times a second at the slowest wait.
  for (const [jitter, waits] of [[0, [4, 8, 20, 20, 20]], [1, [12, 16, 30, 30, 30]]] as const) {
    let calls = 0;
    let broken = true;
    const response = () => new Response(null, { status: 502 });
    t.mock.method(globalThis, "fetch", async () => response());
    const tab = harness(async () => {
      calls++;
      return broken ? fetchLiveTicket() : GRANT;
    }, false, () => jitter);
    tab.open();
    await settle();
    tab.open();
    await settle();
    for (const [index, seconds] of waits.entries()) {
      tab.open();
      await settle();
      const during = tab.open();
      await settle();
      assert.deepEqual(during.events, [["refused", String(seconds * 1_000)]]);
      tab.advance(seconds * 1_000 - 1);
      const last = tab.open();
      await settle();
      assert.deepEqual(last.events, [["refused", "1"]]);
      assert.equal(calls, index + 3, "resubscription cannot spend another ticket during the wait");
      tab.advance(1);
    }
    broken = false;
    tab.open();
    await settle();
    const socket = tab.sockets.at(-1)!;
    socket.onmessage!({ data: 'event: status\ndata: {"state":"connecting"}\n\n' });
    assert.ok(tab.state.failures >= 3, "connecting is not recovery");
    socket.onmessage!({ data: 'event: prices\ndata: {"p":2}\n\n' });
    assert.equal(tab.state.failures, 0);
    socket.onclose!({ code: 1006 });
    tab.open();
    await settle();
    assert.equal(tab.sockets.length, 2, "a later ordinary drop starts fresh");
  }
});

// This fails if a tab whose own network was down for a minute waits longer than 3 s to try again, or a dead edge gets that pace for ever.
test("while nothing answers the ticket, the tab tries every 1 to 3 s, after 30 tries every 3 to 7 s, and the first answer opens the socket", async (t) => {
  for (const [jitter, seconds, later] of [[0, 1, 3], [1, 3, 7]] as const) {
    let down = true;
    t.mock.method(globalThis, "fetch", async () => {
      if (down) throw new TypeError("Failed to fetch");
      return Response.json({ ...GRANT, ticket: `t.${"a".repeat(43)}` });
    });
    const tab = harness(() => fetchLiveTicket(), false, () => jitter);
    for (let i = 0; i < 2; i++) {
      tab.open();
      await settle();
    }
    for (let i = 0; i < 32; i++) {
      const { events } = tab.open();
      await settle();
      const wait = (i < 30 ? seconds : later) * 1_000;
      assert.deepEqual(events, [["refused", String(wait)]]);
      tab.advance(wait);
    }
    down = false;
    const back = tab.open();
    await settle();
    assert.deepEqual([back.events, tab.sockets.length], [[], 1]);
  }
});

test("ticket refusals and server retry deadlines stay outside the fast retry schedule", async (t) => {
  const now = Date.UTC(2026, 11, 13);
  t.mock.method(Date, "now", () => now);
  let response: Response;
  t.mock.method(globalThis, "fetch", async () => response);
  for (const [status, after, wait] of [
    [401, "", 60], [403, "", 60], [429, "", 60], [429, "120", 120],
    [503, new Date(now + 180_000).toUTCString(), 180],
  ] as const) {
    response = new Response(null, { status, headers: { "Retry-After": after } });
    const tab = harness(() => fetchLiveTicket(), false, () => 0);
    const attempt = tab.open();
    await settle();
    assert.deepEqual(attempt.events, [["refused", String(wait * 1_000)]]);
    tab.advance(wait * 1_000 - 1);
    const next = tab.open();
    await settle();
    assert.deepEqual(next.events, [["refused", "1"]]);
  }
  response = new Response(null, { status: 502 });
  const tab = harness(() => fetchLiveTicket(), false, () => 0.5);
  for (let i = 0; i < 3; i++) {
    tab.open();
    await settle();
  }
  const probe = tab.open();
  await settle();
  assert.deepEqual(probe.events, [["refused", "8000"]]);
});

test("three policy refusals keep the long wait even before a socket speaks", async () => {
  const tab = harness(async () => GRANT, false, () => 0);
  for (let i = 0; i < 3; i++) {
    tab.open();
    await settle();
    tab.sockets.at(-1)!.onclose!({ code: 1008 });
  }
  const next = tab.open();
  await settle();
  assert.deepEqual(next.events, [["refused", String(LIVE_BACKOFF_MS)]]);
});

test("a late Retry-After still applies to the tab without notifying the closed source", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429, headers: { "Retry-After": "120" } }));
  const tab = harness(() => fetchLiveTicket(), false, () => 0);
  const old = tab.open();
  old.source.close();
  await settle();
  assert.deepEqual(old.events, []);
  tab.advance(1_000);
  const next = tab.open();
  await settle();
  assert.deepEqual(next.events, [["refused", "119000"]]);
});

test("a late first source cannot reuse a grant across suspension", async t => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json({ url: GRANT.url, ticket: `t${++requests}.${"a".repeat(43)}` }));
  const take = prepareLiveTicket(liveSourceState());
  await settle();
  now += 90_000;
  assert.equal((await take())?.ticket, `t2.${"a".repeat(43)}`);
  assert.equal(requests, 2);
});

for (const [status, delay] of [[204, LIVE_OFF_MS], [429, 120_000]] as const) {
  test(`unclaimed ${status} waits only until the original cooldown expires`, async t => {
    let now = 1_000;
    t.mock.method(Date, "now", () => now);
    t.mock.method(Math, "random", () => 0);
    let requests = 0;
    t.mock.method(globalThis, "fetch", async () => ++requests === 1
      ? new Response(null, { status, headers: { "Retry-After": "120" } })
      : Response.json({ url: GRANT.url, ticket: `t.${"a".repeat(43)}` }));
    const tab = harness(() => take(), false, () => 0);
    const take = prepareLiveTicket(tab.state);
    await settle();
    assert.equal(tab.state.offUntil, now + delay);
    tab.advance(delay - 250);
    now += delay - 250;
    const early = tab.open();
    await settle();
    assert.deepEqual(early.events, [["refused", "250"]]);
    assert.equal(requests, 1);
    tab.advance(251);
    now += 251;
    tab.open();
    await settle();
    assert.equal(requests, 2);
    assert.equal(tab.sockets.length, 1);
  });
}

test("a ticket nothing answers takes back that a wrongly offline browser is online, and an answer proves it", async (t) => {
  network.onLine = false;
  t.after(() => { network.onLine = true; });
  const heard: boolean[] = [];
  t.after(browserConnectivity.subscribe(() => heard.push(browserConnectivity.online())));
  const answers = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  await assert.rejects(fetchLiveTicket());
  assert.deepEqual(heard, [true], "any answer");
  answers.mock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
  await assert.rejects(fetchLiveTicket());
  assert.deepEqual(heard, [true, false], "no way through");
  browserConnectivity.asking()(true);
  answers.mock.mockImplementation((_path, init) => new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason))));
  await assert.rejects(fetchLiveTicket(5), { name: "TimeoutError" });
  assert.deepEqual(heard, [true, false, true, false], "nor within the time it has");
});
