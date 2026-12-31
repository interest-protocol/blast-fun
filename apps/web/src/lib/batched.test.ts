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
