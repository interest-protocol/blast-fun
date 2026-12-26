import assert from "node:assert/strict";
import test from "node:test";
import { homeRankEvent, type HomeRankSnapshot } from "@blast/core/modules/social/contracts/home-rank.ts";
import { HomeRankFeed } from "./home-rank-feed.ts";

const snapshot = (revision: number): HomeRankSnapshot => ({
  kind: "home_discover_24h", revision, clock_ms: 10, dex_clock_ms: null, market_checkpoint: 5, presale_checkpoint: 0, total: 0, rows: [],
});
const wire = (revision: number) => JSON.stringify(snapshot(revision));
const unavailable = "event: home_rank_unavailable\ndata: {}\n\n";
const strings = (frames: Uint8Array[]) => frames.map(frame => new TextDecoder().decode(frame));

test("one reader reports loss once, fences revisions, restores replay and stops an in-flight read", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  let pending: (value: unknown) => void = () => assert.fail("no pending read");
  const feed = new HomeRankFeed({ execute() {
    reads++;
    return new Promise((resolve, reject) => { pending = value => value instanceof Error ? reject(value) : resolve(value); });
  } }, "site");
  t.after(() => feed.stop());
  const poll = async (value: unknown) => {
    t.mock.timers.tick(1_000);
    pending(value);
    await Promise.resolve();
  };
  const frames: Uint8Array[] = [];
  const attach = (frame: Uint8Array) => { frames.push(frame); };
  feed.subscribe(attach);
  t.mock.timers.tick(9_000);
  assert.equal(reads, 1, "a slow read cannot overlap the next one");
  pending("");
  await Promise.resolve();
  assert.deepEqual(frames, [], "no loss before a subscriber receives its first good page");
  await poll(wire(7));
  const replay: Uint8Array[] = [];
  const listener = (frame: Uint8Array) => { replay.push(frame); };
  feed.subscribe(listener);
  feed.subscribe(listener);
  assert.equal(replay.length, 1);
  assert.equal(replay[0], frames[0], "new tabs get the already encoded bytes");
  feed.unsubscribe(listener);

  await poll(new Error("Redis offline"));
  assert.deepEqual(strings(frames), [homeRankEvent(wire(7)), unavailable]);
  feed.subscribe(listener);
  for (const invalid of ["", "{", "x".repeat(16_385), wire(6), JSON.stringify({ ...snapshot(8), rows: [{}] })]) {
    await poll(invalid);
  }
  assert.equal(frames.length, 2, "one loss for the whole outage");
  assert.equal(replay.length, 1, "late tabs receive neither stale state nor a loss for state they never held");
  await poll(wire(7));
  assert.equal(frames[2], replay[1], "same-revision recovery is redelivered to active subscribers");
  assert.deepEqual(strings(replay), [homeRankEvent(wire(7)), homeRankEvent(wire(7))]);
  await poll("");
  assert.equal(strings(frames).at(-1), unavailable, "expiry also invalidates healthy subscribers");
  assert.equal(strings(replay).at(-1), unavailable);
  feed.unsubscribe(listener);
  await poll(wire(8));
  await poll(wire(8));
  assert.deepEqual(strings(frames), [
    homeRankEvent(wire(7)), unavailable, homeRankEvent(wire(7)), unavailable, homeRankEvent(wire(8)),
  ]);
  feed.unsubscribe(attach);
  await poll(wire(9));
  assert.equal(frames.length, 5);
  t.mock.timers.tick(1_000);
  const atStop = reads;
  feed.stop();
  pending(wire(10));
  await Promise.resolve();
  feed.subscribe(listener);
  t.mock.timers.tick(60_000);
  assert.equal(reads, atStop);
  assert.equal(replay.length, 3);
});
