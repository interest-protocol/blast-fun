import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createRedisConnection } from "@blast/core/lib/redis.ts";
import {
  HOME_LANES_SNAPSHOT_MAX_BYTES,
  homeLanesSnapshotKey,
  homeLanesStateKey,
  type HomeLanesSnapshot,
} from "@blast/core/modules/social/contracts/home-lanes.ts";
import { HomeLaneFeed } from "./home-lanes.ts";

const url = process.env.BLAST_TEST_REDIS_URL;
const skip = url ? false : "BLAST_TEST_REDIS_URL is not set";
const NO_ORDER = { "5m": [], "1h": [], "6h": [], "24h": [] };
const empty = { coins: [], order: NO_ORDER };
const snapshot = (revision: number, clockMs: number): HomeLanesSnapshot => ({
  kind: "home_lanes",
  revision,
  clock_ms: clockMs,
  lanes: { new: empty, graduating: empty, graduated: empty },
});

/** A feed on its own namespace of a disposable Redis, written the way the publisher writes it. */
async function harness() {
  assert.ok(url);
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(url).hostname));
  const redis = createRedisConnection(url, "cache");
  // A cache connection refuses commands until it is connected; the feed polls from its first tick.
  await redis.warm();
  const namespace = `test:${randomUUID()}`;
  const body = homeLanesSnapshotKey(namespace);
  const state = homeLanesStateKey(namespace);
  const publish = async (revision: number, digest: string, json: string) => {
    // One script, as the publisher writes them: a poll never sees the new token with the old body.
    await redis.execute([
      "EVAL",
      "redis.call('HSET', KEYS[1], 'revision', ARGV[1], 'digest', ARGV[2]); redis.call('SET', KEYS[2], ARGV[3]); return 1",
      "2",
      state,
      body,
      String(revision),
      digest,
      json,
    ]);
  };
  const seen: number[] = [];
  const staleness: boolean[] = [];
  const feed = new HomeLaneFeed(redis, namespace, 5);
  feed.subscribe(
    (each) => seen.push(each.clock_ms),
    (stale) => staleness.push(stale),
  );
  /** Waits until `check` holds, or fails after five seconds (room for a stalled Redis on a busy host). */
  const until = async (check: () => boolean, what: string) => {
    for (let i = 0; i < 1_000 && !check(); i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(check(), what);
  };
  /** Lets the feed poll a few more times. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  const close = () => {
    feed.stop();
    redis.close();
  };
  return { redis, body, state, publish, seen, staleness, until, settle, close };
}

test(
  "the real probe reads a new body when only the digest moves, as after a flush reuses a revision",
  { skip },
  async (t) => {
    const h = await harness();
    t.after(h.close);
    await h.publish(1, "a", JSON.stringify(snapshot(1, 5_000)));
    await h.until(() => h.seen.length === 1, "the first body is read");
    await h.settle();
    assert.deepEqual(
      h.seen,
      [5_000],
      "an unchanged revision and digest bring no new snapshot",
    );
    // Same revision, new digest and body: a token of the revision alone would skip it.
    await h.publish(1, "b", JSON.stringify(snapshot(1, 9_000)));
    await h.until(() => h.seen.length === 2, "a moved digest reads the body");
    assert.deepEqual(h.seen, [5_000, 9_000]);
  },
);

test(
  "a body that lapses and comes back under the same token is read again",
  { skip },
  async (t) => {
    const h = await harness();
    t.after(h.close);
    await h.publish(3, "a", JSON.stringify(snapshot(3, 5_000)));
    await h.until(() => h.seen.length === 1, "the first body is read");
    // The body key lapses (the publisher stopped); the state hash stays.
    await h.redis.execute(["DEL", h.body]);
    await h.until(() => h.staleness.at(-1) === true, "a lapsed key is stale");
    // It comes back with the token the feed last read, and a later clock: the feed must read it, not trust the token.
    await h.redis.execute(["SET", h.body, JSON.stringify(snapshot(3, 7_000))]);
    await h.until(() => h.seen.length === 2, "the returned body is read");
    assert.deepEqual(h.seen, [5_000, 7_000]);
    assert.equal(h.staleness.at(-1), false);
  },
);

test(
  "the probe returns at most HOME_LANES_SNAPSHOT_MAX_BYTES of the body",
  { skip },
  async (t) => {
    const h = await harness();
    t.after(h.close);
    // Valid JSON of exactly `bytes`: spaces before the closing brace, so a body cut short no longer parses.
    const padded = (clockMs: number, bytes: number) => {
      const json = JSON.stringify(snapshot(1, clockMs));
      return `${json.slice(0, -1)}${" ".repeat(bytes - json.length)}}`;
    };
    await h.publish(1, "a", padded(5_000, HOME_LANES_SNAPSHOT_MAX_BYTES));
    await h.until(
      () => h.seen.length === 1,
      "a body at the bound is read whole",
    );
    await h.publish(2, "b", padded(9_000, HOME_LANES_SNAPSHOT_MAX_BYTES + 1));
    await h.settle();
    // A later body proves the feed polled past the oversized one.
    await h.publish(3, "c", JSON.stringify(snapshot(3, 12_000)));
    await h.until(() => h.seen.includes(12_000), "the next body is read");
    assert.deepEqual(
      h.seen,
      [5_000, 12_000],
      "one byte over the bound is cut, so it never parses",
    );
  },
);
