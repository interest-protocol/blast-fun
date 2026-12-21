import assert from "node:assert/strict";
import test from "node:test";
import { createWalletReader } from "./wallet-reads.ts";

test("queues every wallet beyond the old limits and never exceeds concurrency", async () => {
  const read = createWalletReader(3, 0);
  let active = 0;
  let peak = 0;
  const jobs = Array.from({ length: 28 }, (_, i) => read(new AbortController().signal, async () => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return i;
  }));
  assert.deepEqual(await Promise.all(jobs), Array.from({ length: 28 }, (_, i) => i));
  assert.equal(peak, 3);
});

test("closing a layer drops queued lookups, and a failure releases its slot", async () => {
  const read = createWalletReader(1, 0);
  const closed = new AbortController();
  const live = new AbortController();
  const first = read(live.signal, async () => { throw new Error("offline"); });
  let attempted = false;
  const skipped = read(closed.signal, async () => { attempted = true; });
  const last = read(live.signal, async () => "0");
  closed.abort();
  await Promise.all([assert.rejects(skipped, { name: "AbortError" }), assert.rejects(first, /offline/)]);
  assert.equal(await last, "0");
  assert.equal(attempted, false);
});
