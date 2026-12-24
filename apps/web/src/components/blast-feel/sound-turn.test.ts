import assert from "node:assert/strict";
import { after, test } from "node:test";
import { setImmediate as turnOver, setTimeout as wait } from "node:timers/promises";

import { soundTurn, type SoundTurn } from "./sound-turn.ts";

const tabs: SoundTurn[] = [];
after(() => { for (const tab of tabs) tab.stop(); });

test("several open tabs: the one used last plays alone, and closing it hands the turn on", async () => {
  // Node has the browser's own Web Locks, so three "tabs" compete for the real thing.
  const mine = [false, false, false];
  for (const index of mine.keys()) tabs.push(soundTurn((has) => { mine[index] = has; }));
  await wait(20);
  assert.deepEqual(mine, [true, false, false]);
  tabs[2]!.take();
  // Showing a tab reports twice: visibility, then focus.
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

type Ask = { steal: boolean; grant: () => unknown; reject: () => void };

/** Locks that answer only when the test says so. */
function slowLocks() {
  const asks: Ask[] = [];
  const locks = {
    request: (_name: string, options: LockOptions, granted: () => unknown) => new Promise((_resolve, reject) => {
      asks.push({ steal: options.steal === true, grant: granted, reject: () => reject(new DOMException("no", "AbortError")) });
    }),
  } as unknown as LockManager;
  const heard: boolean[] = [];
  return { asks, heard, turn: () => soundTurn((has) => heard.push(has), locks) };
}

test("a late answer to an old request never gives the turn away or takes it", async () => {
  const { asks, heard, turn } = slowLocks();
  const tab = turn();
  tab.take();
  tab.take();
  assert.deepEqual(asks.map(({ steal }) => steal), [false, true], "one request for both reports");
  assert.equal(asks[0]!.grant(), undefined, "the replaced request hands the lock back");
  void asks[1]!.grant();
  asks[0]!.reject();
  await turnOver();
  assert.deepEqual(heard, [true]);

  const late = turn();
  late.stop();
  assert.equal(asks[2]!.grant(), undefined, "stopped before the answer");
  assert.deepEqual(heard, [true]);
  tab.stop();
  assert.deepEqual(heard, [true, false]);
});

test("where the browser gives no lock, a tab asks once and plays only while it is in view", async () => {
  const { asks, heard, turn } = slowLocks();
  const refused = turn();
  refused.take();
  for (const ask of asks) ask.reject();
  await turnOver();
  assert.equal(asks.length, 2, "nothing is asked again");
  assert.deepEqual(heard, [true], "the tab in view plays at once");
  refused.leave();
  assert.deepEqual(heard, [true, false]);

  const seen: boolean[] = [];
  const none = soundTurn((has) => seen.push(has), null as unknown as undefined);
  none.take();
  none.leave();
  assert.deepEqual(seen, [true, false]);
});
