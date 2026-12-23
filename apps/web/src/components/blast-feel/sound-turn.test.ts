import assert from "node:assert/strict";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

import { soundTurn, type SoundTurn } from "./sound-turn.ts";

// Node has the browser's own Web Locks, so three "tabs" compete for the real thing.
const tabs: SoundTurn[] = [];
after(() => { for (const tab of tabs) tab.stop(); });

test("several open tabs: the one used last plays alone, and closing it hands the turn on", async () => {
  const mine = [false, false, false];
  for (const index of mine.keys()) tabs.push(soundTurn((has) => { mine[index] = has; }));
  await wait(20);
  assert.deepEqual(mine, [true, false, false]);
  tabs[2]!.take();
  await wait(20);
  assert.deepEqual(mine, [false, false, true]);
  tabs[1]!.take();
  await wait(20);
  assert.deepEqual(mine, [false, true, false]);
  tabs[1]!.stop();
  await wait(20);
  assert.equal(mine.filter(Boolean).length, 1);
  assert.equal(mine[1], false);
});
