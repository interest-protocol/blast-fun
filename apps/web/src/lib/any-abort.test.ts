import assert from "node:assert/strict";
import test from "node:test";

import { anyAbort } from "./any-abort.ts";

test("it ends with the first signal that ends, for that one's reason", () => {
  const [one, two] = [new AbortController(), new AbortController()];
  const { signal } = anyAbort([undefined, one.signal, null, two.signal]);
  assert.equal(signal.aborted, false);
  two.abort("two");
  one.abort("one");
  assert.deepEqual([signal.aborted, signal.reason], [true, "two"]);
});

test("one that has ended already ends it at once", () => {
  const { signal } = anyAbort([new AbortController().signal, AbortSignal.abort("over")]);
  assert.deepEqual([signal.aborted, signal.reason], [true, "over"]);
});

for (const [how, end] of [["it ends by a signal", "abort"], ["its time is up", "time"], ["it is released", "release"]] as const) {
  test(`it listens to nothing once ${how}`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const account = new AbortController();
    const press = new AbortController();
    const removed = t.mock.method(account.signal, "removeEventListener");
    const { signal, release } = anyAbort([account.signal, press.signal], 1_000);
    if (end === "abort") press.abort("left");
    else if (end === "release") release();
    else t.mock.timers.tick(1_000);
    assert.equal(removed.mock.callCount(), 1);
    account.abort("later");
    t.mock.timers.tick(1_000);
    assert.equal(signal.aborted, end !== "release");
    assert.equal(end === "time" ? signal.reason.name : signal.reason, { abort: "left", time: "TimeoutError", release: undefined }[end]);
  });
}

// Astra, 2026-12-31: Node clears `currentTarget` after the first listener, so the second one missed the end.
test("every one that listens to a signal hears its end", () => {
  const account = new AbortController();
  const listening = [anyAbort([account.signal]), anyAbort([account.signal], 60_000), anyAbort([new AbortController().signal, account.signal])];
  account.abort("switched");
  assert.deepEqual(listening.map(({ signal }) => signal.reason), ["switched", "switched", "switched"]);
});
