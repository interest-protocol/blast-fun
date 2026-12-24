import assert from "node:assert/strict";
import test from "node:test";

import { beginMarketHints, marketHintTransport } from "./market-hints.ts";

const HELLO = JSON.stringify({ type: "hello", provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 10, timestamp_ms: 1_000, observed_ms: 1_020, lag_ms: 20 } });
const PONG = JSON.stringify({ type: "pong" });
const ACTIVITY = JSON.stringify({ type: "activity", activity_id: "row-1" });
function activityOnly() {
  let opened = 0;
  let closed = 0;
  const create = () => {
    opened++;
    return { send: () => {}, close: () => { closed++; }, onmessage: null, onclose: null };
  };
  return { create, opened: () => opened, closed: () => closed };
}

test("a starting market stream is waited for: its hello takes the hints, no activity-only socket opens", () => {
  const carrier = beginMarketHints();
  const fallback = activityOnly();
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const frames: string[] = [];
  hints.onmessage = ({ data }) => frames.push(String(data));
  let disconnected = 0;
  hints.onclose = () => { disconnected++; };
  carrier.frame(ACTIVITY);
  assert.deepEqual(frames, [], "activity before its handshake cannot seize the transport");
  carrier.frame(HELLO);
  carrier.frame(PONG);
  carrier.frame(ACTIVITY);
  assert.deepEqual(frames, [HELLO, PONG, ACTIVITY]);
  assert.equal(fallback.opened(), 0);
  assert.equal(disconnected, 0);
  hints.close();
  carrier.stop();
});

// This fails if the market carrier drops trades sent as they execute, before their checkpoint commits.
test("a market stream forwards provisional trades like committed activity", () => {
  const carrier = beginMarketHints();
  const hints = marketHintTransport("/hints", activityOnly().create, queueMicrotask);
  const frames: string[] = [];
  hints.onmessage = ({ data }) => frames.push(String(data));
  const provisional = JSON.stringify({ type: "activity_provisional", activity_id: "11:0:2:0" });
  carrier.frame(HELLO);
  carrier.frame(provisional);
  assert.deepEqual(frames, [HELLO, provisional]);
  hints.close();
  carrier.stop();
});

// This fails if a tab with a market stream ever holds a second socket for its hints.
test("while a market stream exists its hints wait for it, however long; the activity-only socket opens once it ends", async () => {
  const carrier = beginMarketHints();
  const fallback = activityOnly();
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  let disconnected = 0;
  hints.onclose = () => { disconnected++; };
  carrier.disconnected(); // a missed hello deadline, a refusal or a pause
  await Promise.resolve();
  assert.equal(fallback.opened(), 0);
  assert.equal(disconnected, 0, "a client still choosing keeps waiting");
  const later = marketHintTransport("/hints", fallback.create, queueMicrotask);
  await Promise.resolve();
  assert.equal(fallback.opened(), 0, "a new client waits too");
  later.onclose = () => { disconnected++; };
  carrier.stop();
  assert.equal(fallback.opened(), 2, "with no market stream left, each client opens its own path");
  assert.equal(disconnected, 0);
  hints.close();
  later.close();
});

test("with no market stream the legacy stream opens after the current task, unless one starts in it", async () => {
  const fallback = activityOnly();
  const alone = marketHintTransport("/hints", fallback.create, queueMicrotask);
  assert.equal(fallback.opened(), 0);
  await Promise.resolve();
  assert.equal(fallback.opened(), 1);
  alone.close();
  const beside = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const carrier = beginMarketHints(); // a chart mounting in the same commit
  await Promise.resolve();
  assert.equal(fallback.opened(), 1);
  carrier.frame(HELLO);
  assert.equal(fallback.opened(), 1);
  beside.close();
  carrier.stop();
});

// This fails if Home opens an activity-only socket and closes it unconnected when its price stream starts.
test("a market stream that starts within the grace takes the hints: the activity-only socket never opens", () => {
  const fallback = activityOnly();
  let pending: (() => void) | null = null;
  const hints = marketHintTransport("/hints", fallback.create, (run) => { pending = run; });
  const frames: string[] = [];
  hints.onmessage = ({ data }) => frames.push(String(data));
  const carrier = beginMarketHints(); // Home's prices subscribe once its rows render
  try {
    carrier.frame(HELLO);
    carrier.frame(PONG);
    pending!(); // the grace ends after the market stream began
    carrier.frame(ACTIVITY);
    assert.equal(fallback.opened(), 0, "one socket in the tab");
    assert.deepEqual(frames, [HELLO, PONG, ACTIVITY]);
  } finally {
    hints.close();
    carrier.stop();
  }
  const alone = marketHintTransport("/hints", fallback.create, (run) => { pending = run; });
  assert.equal(fallback.opened(), 0, "nothing opens before the grace ends");
  pending!();
  assert.equal(fallback.opened(), 1, "with no market stream by then, the activity-only socket opens");
  alone.close();
});

// This fails if a hint surface that mounts before the chart keeps its own socket beside the chart's.
test("a chart that starts after the hint client closes its activity-only socket at once", async () => {
  const fallback = activityOnly();
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  let disconnected = 0;
  hints.onclose = () => { disconnected++; };
  await Promise.resolve();
  assert.equal(fallback.opened(), 1);
  const carrier = beginMarketHints();
  assert.equal(fallback.closed(), 1, "the activity-only socket closes before the market socket's hello");
  assert.equal(disconnected, 1, "the client reconnects, and then waits for the market stream");
  const retry = marketHintTransport("/hints", fallback.create, queueMicrotask);
  await Promise.resolve();
  carrier.frame(HELLO);
  assert.equal(fallback.opened(), 1, "one socket in the tab");
  retry.close();
  carrier.stop();
});

test("late hint subscribers reuse the market handshake without another connection or cached activity", async () => {
  const carrier = beginMarketHints();
  carrier.frame(HELLO);
  carrier.frame(PONG);
  carrier.frame(ACTIVITY);
  const fallback = activityOnly();
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const frames: string[] = [];
  hints.onmessage = ({ data }) => frames.push(String(data));
  await Promise.resolve();
  assert.deepEqual(frames, [HELLO, PONG]);
  assert.equal(fallback.opened(), 0);
  carrier.frame(ACTIVITY);
  assert.deepEqual(frames, [HELLO, PONG, ACTIVITY]);
  hints.close();
  carrier.stop();
});

// This fails if a second pong (the server sends one each time a `set` adds a presale) breaks the
// hints: every client must still get it, and a late client replays only the newest.
test("a repeated presale pong reaches every client and a late client replays only the newest", async () => {
  const carrier = beginMarketHints();
  const fallback = activityOnly();
  const early = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const frames: string[] = [];
  early.onmessage = ({ data }) => frames.push(String(data));
  const first = JSON.stringify({ type: "pong", presale_checkpoint: 40 });
  const second = JSON.stringify({ type: "pong", presale_checkpoint: 41 });
  carrier.frame(HELLO);
  carrier.frame(first);
  carrier.frame(second);
  assert.deepEqual(frames, [HELLO, first, second]);
  const late = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const replayed: string[] = [];
  late.onmessage = ({ data }) => replayed.push(String(data));
  await Promise.resolve();
  assert.deepEqual(replayed, [HELLO, second]);
  assert.equal(fallback.opened(), 0);
  early.close();
  late.close();
  carrier.stop();
});

// This fails if a market reconnect opens an activity-only socket beside the market socket it is reopening.
test("a market drop and reconnect opens no activity-only socket: the hints wait for the new hello", async () => {
  const carrier = beginMarketHints();
  carrier.frame(HELLO);
  carrier.frame(PONG);
  const fallback = activityOnly();
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  let lost = 0;
  hints.onclose = () => { lost++; };
  const heldFrames: string[] = [];
  hints.onmessage = ({ data }) => heldFrames.push(String(data));
  await Promise.resolve();
  carrier.disconnected();
  assert.deepEqual(heldFrames, [HELLO, PONG, '{"type":"reader_lost"}']);
  assert.equal(lost, 0, "the carrier owns redial and keeps this listener attached");
  const recovery = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const frames: string[] = [];
  recovery.onmessage = ({ data }) => frames.push(String(data));
  recovery.onclose = () => { lost++; };
  await Promise.resolve();
  carrier.frame(HELLO);
  carrier.frame(PONG);
  carrier.frame(ACTIVITY);
  assert.deepEqual(frames, [HELLO, PONG, ACTIVITY], "the recovered stream carries the hints");
  assert.equal(fallback.opened(), 0, "no activity-only socket at any point");
  assert.deepEqual(heldFrames.slice(-3), [HELLO, PONG, ACTIVITY], "the first new event reaches the original listener before any delay");
  assert.equal(lost, 0);
  hints.close();
  recovery.close();
  carrier.stop();
});

test("an old chart cannot close, invalidate or publish into its replacement's hint transport", async () => {
  const old = beginMarketHints();
  old.frame(HELLO);
  const current = beginMarketHints();
  current.frame(HELLO);
  current.frame(PONG);
  const fallback = activityOnly();
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const frames: string[] = [];
  hints.onmessage = ({ data }) => frames.push(String(data));
  let lost = 0;
  hints.onclose = () => { lost++; };
  old.disconnected();
  old.stop();
  old.frame(ACTIVITY);
  await Promise.resolve();
  assert.equal(lost, 0);
  assert.deepEqual(frames, [HELLO, PONG]);
  current.frame(ACTIVITY);
  assert.equal(frames.at(-1), ACTIVITY);
  assert.equal(fallback.opened(), 0);
  hints.close();
  current.stop();
});

test("invalid, oversized and non-mainnet handshakes cannot replace a healthy hint connection", () => {
  const carrier = beginMarketHints();
  const fallback = activityOnly();
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  carrier.frame("invalid JSON");
  carrier.frame(HELLO.replace("mainnet", "testnet"));
  carrier.frame(" ".repeat(1_025) + HELLO);
  assert.equal(fallback.closed(), 0);
  hints.close();
  carrier.stop();
});
