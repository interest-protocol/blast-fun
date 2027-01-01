import assert from "node:assert/strict";
import test from "node:test";
import { batched } from "./batched.ts";

// Fails if a long list sends all its reads side by side, or if one that fails keeps the rest waiting.
test("no more than four reads are under way, and the next goes when one ends", async () => {
  const ends: (() => void)[] = [];
  let underWay = 0, most = 0;
  const ask = batched(2, async (keys: readonly number[]) => {
    most = Math.max(most, ++underWay);
    await new Promise<void>(resolve => ends.push(resolve));
    underWay--;
    if (keys.includes(0)) throw new Error("down");
    return key => key * 10;
  });
  const answers = Promise.allSettled(Array.from({ length: 13 }, (_, key) => ask(key)));
  const landed = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve)); };
  await landed();
  assert.equal(ends.length, 4);
  for (let read = 0; read < 7; read++) { ends[read]!(); await landed(); }
  assert.equal(most, 4);
  assert.deepEqual((await answers).map(answer => answer.status === "fulfilled" ? answer.value : null), [null, null, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
});

// Fails if a full batch goes at once, so that reads which follow what happens on the page have no ceiling.
test("with a rest, a full batch waits its turn like any other, and the newest keys go first", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });
  const reads: (readonly number[])[] = [];
  const ask = batched(2, async (keys: readonly number[]) => { reads.push(keys); return key => key; }, undefined, 15_000);
  const pass = async (ms: number) => { t.mock.timers.tick(ms); for (let i = 0; i < 5; i++) await new Promise(setImmediate); };
  void ask(0);
  await pass(1);
  assert.deepEqual(reads, [[0]], "the first at once");
  for (let key = 1; key <= 5; key++) void ask(key);
  await pass(14_000);
  assert.equal(reads.length, 1);
  await pass(1_000);
  assert.deepEqual(reads.splice(0), [[0], [4, 5]]);
  await pass(15_000);
  await pass(15_000);
  assert.deepEqual(reads, [[2, 3], [1]], "one read each time, until nobody waits");
});
