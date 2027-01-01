import assert from "node:assert/strict";
import test from "node:test";

import { GATE_REFUSAL_HEADER, GATE_REFUSAL_VALUE } from "@blast/core/lib/web-security/api-gate-protocol.ts";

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

test("a request that is cut off at the caller's limit may have arrived, and one whose sign-in is still read by then never leaves", async () => {
  for (const [tokenMs, status, requests] of [[0, "executed", 1], [60, "refused", 0]] as const) {
    let count = 0;
    const fetch = ((_url: string, init: RequestInit) => new Promise((_, reject) => {
      count += 1;
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
    })) as typeof globalThis.fetch;
    const getAccessToken = () => new Promise<string>((resolve) => setTimeout(resolve, tokenMs, "t"));
    const sent = await sendSponsored({ getAccessToken, fetch, withinMs: 30 }, "r".repeat(8), "sig");
    assert.deepEqual([sent, count], [status === "executed" ? { status, executed: "unknown" } : { status, refusal: { status, code: "request_cancelled", retryAfterSeconds: null } }, requests]);
  }
});

// Astra, 2027-01-01: a phone slept, its sign-in came back before the overdue timer ran, and a third request left at 16 seconds.
for (const [before, when, status, requests] of [
  [["busy", "busy"], "the third sign-in is read", "refused", 2],
  [["service_unavailable"], "the second sign-in is read", "executed", 1],
  [["unauthorized"], "a new sign-in is read for the one refused", "refused", 1],
  [["gate_required"], "the page's own pass is renewed", "refused", 2],
] as const) {
  test(`no request leaves once the caller's time is over, when a phone sleeps while ${when}: ${status}`, async (t) => {
    let now = 0;
    t.mock.method(Date, "now", () => now);
    const left: string[] = [...before];
    const paths: string[] = [];
    let tokens = 0;
    t.mock.method(globalThis, "fetch", async (path: string) => {
      paths.push(path);
      if (path === "/api/gate") {
        now = 16_000;
        return new Response(null, { status: 204 });
      }
      const code = left.shift();
      assert.ok(code, "this request left too late");
      if (code === "gate_required") return Response.json({ error: { code } }, { status: 401, headers: { [GATE_REFUSAL_HEADER]: GATE_REFUSAL_VALUE } });
      return Response.json({ error: { code } }, { status: code === "unauthorized" ? 401 : 503 });
    });
    const getAccessToken = async () => {
      tokens += 1;
      // Only the sign-in for the request after the last one answered here takes that long.
      if (left.length === 0) now = 16_000;
      return `t${tokens}`;
    };
    const sent = await sendSponsored({ getAccessToken, withinMs: 15_000, busyWaitsMs: [5, 5] }, "r".repeat(8), "sig");
    assert.deepEqual([sent.status, paths.length], [status, requests]);
  });
}
