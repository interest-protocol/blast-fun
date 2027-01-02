import assert from "node:assert/strict";
import { test } from "node:test";

import { idleCode } from "./idle-code.ts";

test("one module for many eligible rows, cancelled when the last one leaves, waits for the tab to be in front", async (t) => {
  const timers = new Map<number, () => void>();
  const connection = { saveData: false, effectiveType: "4g" };
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const turn = (to: "hidden" | "visible") => { page.visibilityState = to; page.dispatchEvent(new Event("visibilitychange")); };
  const original = ["window", "document", "navigator"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  t.after(() => {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const browser = {
    setTimeout(run: () => void) { const id = timers.size + 1; timers.set(id, run); return id; },
    clearTimeout(id: number) { timers.delete(id); },
  };
  Object.defineProperties(globalThis, {
    window: { value: browser, configurable: true },
    document: { value: page, configurable: true },
    navigator: { value: { connection }, configurable: true },
  });
  let calls = 0;
  const load = () => { calls++; };
  const a = idleCode(load);
  const b = idleCode(load);
  a?.();
  assert.equal(timers.size, 1);
  b?.();
  assert.equal(timers.size, 0);
  connection.saveData = true;
  assert.equal(idleCode(load), undefined);
  connection.saveData = false;
  connection.effectiveType = "slow-2g";
  assert.equal(idleCode(load), undefined);
  connection.effectiveType = "4g";
  turn("hidden");
  const behind = idleCode(load);
  assert.equal(timers.size, 0, "a tab behind another one loads nothing");
  behind?.();
  turn("visible");
  assert.equal(timers.size, 0, "what left while the tab was behind stays cancelled");
  idleCode(load);
  turn("hidden");
  assert.equal(timers.size, 0, "a tab that goes behind stops waiting");
  turn("visible");
  assert.equal(calls, 0);
  timers.get(1)!();
  assert.equal(calls, 1, "the same request loads once the tab is in front");
  turn("hidden");
  turn("visible");
  assert.equal(timers.size, 0, "a loaded module is never asked for again");
  assert.equal(idleCode(load), undefined);

  // Code that did not come is asked for again by whoever wants it next, and once it has come, no more.
  const answers = [false, true];
  let asks = 0;
  const shaky = () => Promise.resolve(answers[asks++]);
  const last = () => [...timers.values()].at(-1)!();
  idleCode(shaky);
  last();
  assert.equal(idleCode(shaky), undefined, "its answer is on its way");
  await Promise.resolve();
  assert.ok(idleCode(shaky));
  last();
  await Promise.resolve();
  assert.equal(idleCode(shaky), undefined);
  assert.equal(asks, 2);
});
