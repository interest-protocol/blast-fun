import assert from "node:assert/strict";
import { test } from "node:test";

import { POSTS_SEEN_KEY, readPostsSeen, shouldAsk, UNREAD_POSTS_GAP_MS, writePostsSeen, type SeenStorage } from "./unread-posts.ts";

function store(initial?: string): SeenStorage & { readonly held: Map<string, string> } {
  const held = new Map<string, string>();
  if (initial !== undefined) held.set(POSTS_SEEN_KEY, initial);
  return { held, getItem: (key) => held.get(key) ?? null, setItem: (key, value) => void held.set(key, value) };
}

test("watermark: a time this device really read Posts, or nothing", () => {
  assert.equal(readPostsSeen(store()), null, "a device that never opened Posts has nothing unread");
  assert.equal(readPostsSeen(store("1764800000000")), 1_764_800_000_000);
  assert.equal(readPostsSeen(store("0")), null, "the epoch is not a read");
  assert.equal(readPostsSeen(store("-5")), null);
  assert.equal(readPostsSeen(store("tomorrow")), null, "a value nobody wrote reads as never");
  assert.equal(readPostsSeen(store("1.5")), null);
  assert.equal(readPostsSeen(null), null, "a private window has no storage at all");
});

test("watermark: written whole, and a refusing storage changes nothing", () => {
  const held = store();
  writePostsSeen(held, 1_764_800_000_123.7);
  assert.equal(held.held.get(POSTS_SEEN_KEY), "1764800000123");
  assert.doesNotThrow(() => writePostsSeen({ getItem: () => null, setItem: () => { throw new Error("denied"); } }, 1));
  assert.doesNotThrow(() => writePostsSeen(null, 1));
});

test("asking: never while reading Posts, never without a watermark, once in five minutes", () => {
  const now = 1_764_800_000_000;
  assert.equal(shouldAsk(now - 60_000, false, null, now), true, "the first look asks");
  assert.equal(shouldAsk(now - 60_000, true, null, now), false, "the tab being read needs no dot");
  assert.equal(shouldAsk(null, false, null, now), false, "nothing is unread before anything is read");
  assert.equal(shouldAsk(now - 60_000, false, now - 1_000, now), false, "coming back twice asks once");
  assert.equal(shouldAsk(now - 60_000, false, now - UNREAD_POSTS_GAP_MS, now), true, "five minutes on, it asks again");
});
