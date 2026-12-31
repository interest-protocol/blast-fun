import assert from "node:assert/strict";
import test from "node:test";

import { sendSponsored } from "./sponsored-transaction.ts";

for (const [code, status, calls] of [["busy", "refused", 1], ["service_unavailable", "executed", 3]] as const) {
  test(`leaving after a ${code} ends as ${status}`, async () => {
    const leave = new AbortController();
    let count = 0;
    const fetch: typeof globalThis.fetch = async () => {
      count += 1;
      setTimeout(() => leave.abort(), 0);
      return Response.json({ error: { code } }, { status: 503 });
    };
    const sent = await sendSponsored({ getAccessToken: async () => "t", fetch, leave: leave.signal, busyWaitsMs: [5, 5] }, "r".repeat(8), "sig");
    assert.deepEqual([sent.status, count], [status, calls]);
  });
}

// Astra, 2026-12-31: nothing had left, and the page said that it may have.
for (const [before, status] of [[[], "refused"], [["busy"], "refused"], [["service_unavailable"], "executed"], [["service_unavailable", "busy"], "executed"]] as const) {
  test(`an account that changes while the sign-in is read, after ${before.join(" and ") || "nothing"}, ends as ${status}`, async () => {
    const account = new AbortController();
    const left: string[] = [...before];
    let count = 0;
    const getAccessToken = async () => {
      if (left.length === 0) account.abort();
      return "t";
    };
    const fetch: typeof globalThis.fetch = async () => {
      count += 1;
      return Response.json({ error: { code: left.shift() } }, { status: 503 });
    };
    const sent = await sendSponsored({ getAccessToken, fetch, signal: account.signal, busyWaitsMs: [5, 5] }, "r".repeat(8), "sig");
    assert.deepEqual([sent.status, count], [status, before.length]);
  });
}
