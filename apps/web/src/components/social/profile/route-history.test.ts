import assert from "node:assert/strict";
import test from "node:test";
import { reserveHistoryRead } from "./route-history.ts";

const fresh = () => new AbortController().signal;

test("manual and scroll reads share the same sliding start budget", async t => {
  const starts: number[] = [];
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  const doc = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: { hidden: false }, configurable: true });
  t.after(() => {
    if (doc) Object.defineProperty(globalThis, "document", doc);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const wait = async (_signal: AbortSignal, delay: number) => t.mock.timers.tick(delay);
  for (let i = 0; i < 41; i++) await reserveHistoryRead(starts, fresh(), wait);
  assert.equal(starts.length, 40);
  assert.equal(starts[0], 100_550);
  assert.equal(starts.at(-1), 160_001);
  await assert.rejects(reserveHistoryRead(starts, AbortSignal.abort(), wait));
});
