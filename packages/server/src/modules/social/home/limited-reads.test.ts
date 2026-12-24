import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { limitedReads } from "./limited-reads.ts";

type Read = ReadableDatabase["read"];

/** A database whose reads stay open until `finish`, counting how many are open. */
function heldDatabase() {
  const open: Array<() => void> = [];
  const seen = { active: 0, peak: 0, calls: [] as unknown[][] };
  const read = (async (...args: Parameters<Read>) => {
    seen.calls.push(args);
    seen.active += 1;
    seen.peak = Math.max(seen.peak, seen.active);
    await new Promise<void>((resolve) => open.push(resolve));
    seen.active -= 1;
    return { rows: [{ text: args[0] }] };
  }) as unknown as Read;
  return { db: { read }, seen, finish: () => open.shift()?.() };
}

test("two databases sharing the slots never send more than the limit at once, and every read is answered", async () => {
  const { db, seen, finish } = heldDatabase();
  const slots = createSemaphore(4);
  // Two builds, as two windows refreshing together.
  const builds = [limitedReads(db, slots, 5_000), limitedReads(db, slots, 5_000)];
  const reads = builds.flatMap((build, each) => Array.from({ length: 10 }, (_, index) => build.read(`SELECT ${each}${index}`, [index], "array")));
  const all = Promise.all(reads);
  let done = false;
  void all.then(() => { done = true; });
  await sleep(0);
  assert.equal(seen.active, 4);
  while (!done) {
    finish();
    await sleep(0);
  }
  assert.equal(seen.peak, 4);
  assert.equal(seen.calls.length, 20);
  assert.deepEqual(seen.calls[0], ["SELECT 00", [0], "array"]);
  assert.deepEqual((await all)[0]!.rows, [{ text: "SELECT 00" }]);
  assert.equal(slots.active, 0);
});

test("a failed read gives its slot back", async () => {
  const slots = createSemaphore(1);
  const failing = { read: () => Promise.reject(new Error("57014")) } as unknown as ReadableDatabase;
  const limited = limitedReads(failing, slots, 1_000);
  await assert.rejects(limited.read("SELECT 1"), /57014/);
  await assert.rejects(limited.read("SELECT 2"), /57014/);
  assert.equal(slots.active, 0);
});

test("a read that waits too long is service_unavailable and never reaches the database", async () => {
  const { db, seen, finish } = heldDatabase();
  const limited = limitedReads(db, createSemaphore(1), 20);
  const first = limited.read("SELECT 1");
  await assert.rejects(limited.read("SELECT 2"), { code: "service_unavailable" });
  assert.equal(seen.calls.length, 1);
  finish();
  await first;
});
