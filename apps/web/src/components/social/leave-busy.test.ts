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
