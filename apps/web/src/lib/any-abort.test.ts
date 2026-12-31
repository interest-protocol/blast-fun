import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";

import { anyAbort, withAnyAbort } from "./any-abort.ts";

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

test("the work's signals are let go of once it has its answer, or none", async (t) => {
  const page = new AbortController();
  const added = t.mock.method(page.signal, "addEventListener");
  const removed = t.mock.method(page.signal, "removeEventListener");
  const parsed = Promise.withResolvers<string>();
  const read = withAnyAbort([page.signal], 60_000, () => parsed.promise);
  assert.deepEqual([added.mock.callCount(), removed.mock.callCount()], [1, 0], "still listening while the answer is read");
  parsed.resolve("answer");
  assert.equal(await read, "answer");
  assert.equal(removed.mock.callCount(), 1);
  await assert.rejects(withAnyAbort([page.signal], 60_000, () => Promise.reject(new Error("network"))), /network/);
  assert.equal(removed.mock.callCount(), 2);
});

/** A server whose answers begin and never end, and what it still has open. */
async function endless(t: TestContext, status: number) {
  const answers: ServerResponse[] = [];
  const server = createServer((_, response) => {
    answers.push(response);
    response.writeHead(status, { "content-type": "application/json" }).write("{");
  }).listen(0);
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, answers };
}

// Astra, 2026-12-31: letting go of the signals alone left an error's unread body on its way, with nothing to end it.
test("an answer that is refused unread is cancelled", async (t) => {
  const { url, answers } = await endless(t, 503);
  await assert.rejects(withAnyAbort([new AbortController().signal], 60_000, async (signal) => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("refused");
    return response.json();
  }), /refused/);
  await once(answers[0]!, "close");
});

test("leaving while the answer is read ends it", async (t) => {
  const { url, answers } = await endless(t, 200);
  const page = new AbortController();
  const reading = Promise.withResolvers<void>();
  const read = withAnyAbort([page.signal], 60_000, async (signal) => {
    const response = await fetch(url, { signal });
    reading.resolve();
    return response.json();
  });
  await reading.promise;
  page.abort(new Error("left"));
  await assert.rejects(read, /left/);
  await once(answers[0]!, "close");
});
