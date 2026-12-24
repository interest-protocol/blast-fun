import assert from "node:assert/strict";
import { test } from "node:test";

import { idleCode } from "./idle-code.ts";

test("one module for many eligible rows, cancelled when the last one leaves", (t) => {
  const timers = new Map<number, () => void>();
  const connection = { saveData: false, effectiveType: "4g" };
  const page = { visibilityState: "visible" };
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
  idleCode(load);
  page.visibilityState = "hidden";
  timers.get(1)!();
  assert.equal(calls, 0);
  page.visibilityState = "visible";
  idleCode(load);
  timers.get(2)!();
  assert.equal(idleCode(load), undefined);
  assert.equal(calls, 1);
});
