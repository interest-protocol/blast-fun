import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { z } from "@blast/core/lib/zod.ts";

import { callSocialApi } from "./social-api.ts";
import { call as callCreateApi, uploadAllowlist } from "./create/create-client.ts";
import { createTrade } from "./trades/trades-client.ts";
import { whileBusy } from "./while-busy.ts";

const BUSY = { status: "refused", code: "busy", httpStatus: 503, retryAfterSeconds: 1 } as const;
const DONE = { status: "ok", httpStatus: 200 } as const;

/** Runs `work` with every wait over at once, and says how long each would have been. */
async function skippingWaits<Result>(t: TestContext, work: () => Promise<Result>): Promise<{ result: Result; waits: number[] }> {
  const waits: number[] = [];
  t.mock.method(globalThis, "setTimeout", (end: () => void, ms: number) => {
    waits.push(ms);
    queueMicrotask(end);
    return 0;
  });
  return { result: await work(), waits };
}

const answers = <Answer>(...list: Answer[]) => {
  const call = async () => list[Math.min(call.count++, list.length - 1)]!;
  call.count = 0;
  return call;
};

test("a call that found no place is made again and gets its answer", async (t) => {
  const call = answers<typeof BUSY | typeof DONE>(BUSY, BUSY, DONE);
  const told: number[] = [];
  const { result, waits } = await skippingWaits(t, () => whileBusy(call, { onBusy: (ms) => told.push(ms) }));
  assert.deepEqual(result, DONE);
  assert.equal(call.count, 3);
  assert.deepEqual(told, waits);
  assert.ok(waits[0]! >= 1_000 && waits[0]! <= 2_000, `first wait ${waits[0]}`);
  assert.ok(waits[1]! >= 2_000 && waits[1]! <= 3_000, `second wait ${waits[1]}`);
});

test("it gives up after its waits, and waits as long as the server asked", async (t) => {
  const call = answers({ ...BUSY, retryAfterSeconds: 5 });
  const { result, waits } = await skippingWaits(t, () => whileBusy(call, { busyWaitsMs: [10, 10, 10] }));
  assert.equal(result.code, "busy");
  assert.equal(call.count, 4);
  assert.ok(waits.every((ms) => ms >= 5_000 && ms <= 6_000), String(waits));
});

test("an answer from a route is never asked for again: it may have done something", async () => {
  for (const answer of [
    { status: "refused", code: "service_unavailable", httpStatus: 503 },
    { status: "refused", code: "quote_busy", httpStatus: 503 },
    { status: "refused", code: "rate_limited", httpStatus: 429 },
    { status: "error", code: "network_unavailable" },
    { status: "error", code: "invalid_response", httpStatus: 503 },
  ]) {
    const call = answers(answer);
    assert.equal(await whileBusy(call), answer);
    assert.equal(call.count, 1);
  }
});

test("giving up ends the wait, and nothing is sent after it", async () => {
  const controller = new AbortController();
  const call = answers(BUSY);
  const asked = whileBusy(call, { signal: controller.signal, busyWaitsMs: [60_000] });
  setTimeout(() => controller.abort(), 5);
  assert.equal(await asked, BUSY);
  assert.equal(call.count, 1);
});

test("an action is never repeated by another account", async (t) => {
  const page = { cookie: "blast_session_version=one" };
  t.after(() => { Reflect.deleteProperty(globalThis, "document"); });
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  const call = answers(BUSY);
  const { result } = await skippingWaits(t, () => whileBusy(call, {
    onBusy: () => Object.defineProperty(globalThis, "document", { configurable: true, value: { cookie: "blast_session_version=two" } }),
  }));
  assert.equal(result, BUSY);
  assert.equal(call.count, 1);
});

test("an action is never repeated once another tab has changed the account", async (t) => {
  const page = { cookie: "blast_session_version=one" };
  t.after(() => { Reflect.deleteProperty(globalThis, "document"); });
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  const call = answers(BUSY);
  const { result } = await skippingWaits(t, () => whileBusy(call, { onBusy: () => { page.cookie = "blast_session_version=two"; } }));
  assert.equal(result, BUSY);
  assert.equal(call.count, 1);
});

test("an action is never repeated once the account changes while the sign-in is read", async (t) => {
  t.after(() => { Reflect.deleteProperty(globalThis, "document"); });
  const contract = z.object({ id: z.number() });
  type Api = Parameters<typeof callSocialApi>[0];
  const actions: Record<string, (api: Api) => Promise<Readonly<{ status: string }>>> = {
    social: (api) => callSocialApi(api, "/api/social/x", { method: "POST" }, contract),
    trade: (api) => createTrade(api, {} as Parameters<typeof createTrade>[1]),
    create: (api) => callCreateApi(api, "/api/social/create/x", { method: "POST" }, contract),
    allowlist: (api) => uploadAllowlist(api, new Blob(["a"]), "sui"),
  };
  // Another tab replaces the cookie, or this page itself moves to another sign-in.
  const switches = [(page: { cookie: string }) => { page.cookie = "blast_session_version=two"; },
    () => Object.defineProperty(globalThis, "document", { configurable: true, value: { cookie: "blast_session_version=two" } })];
  for (const [name, action] of Object.entries(actions)) for (const change of switches) {
    const page = { cookie: "blast_session_version=one" };
    Object.defineProperty(globalThis, "document", { configurable: true, value: page });
    let tokens = 0;
    const sent: (string | null)[] = [];
    const api: Api = {
      getAccessToken: async () => {
        tokens += 1;
        if (tokens === 2) change(page);
        return tokens === 1 ? "first" : "second";
      },
      fetch: (async (_path: string, init: RequestInit) => {
        sent.push(new Headers(init.headers).get("authorization"));
        return Response.json({ error: { code: "busy" } }, { status: 503, headers: { "retry-after": "1" } });
      }) as typeof fetch,
    };
    const { result } = await skippingWaits(t, () => action(api));
    assert.deepEqual(sent, ["Bearer first"], name);
    assert.equal(tokens, 2, name);
    assert.equal("code" in result && result.code, "busy", `${name}: the answer is still that nothing was done`);
    t.mock.restoreAll();
  }
});

test("nothing goes out for another account on the first call either: not once the sign-in is read, nor again after a 401", async (t) => {
  t.after(() => { Reflect.deleteProperty(globalThis, "document"); });
  for (const changesAt of [1, 2, 3]) {
    const page = { cookie: "blast_session_version=one" };
    Object.defineProperty(globalThis, "document", { configurable: true, value: page });
    const sent: (string | null)[] = [];
    let tokens = 0;
    const answer = await callSocialApi({
      getAccessToken: async () => {
        tokens += 1;
        if (tokens === changesAt) page.cookie = "blast_session_version=two";
        return `token ${tokens}`;
      },
      fetch: (async (_path: string, init: RequestInit) => {
        sent.push(new Headers(init.headers).get("authorization"));
        return Response.json({ error: { code: "unauthorized" } }, { status: 401 });
      }) as typeof fetch,
    }, "/api/social/x", { method: "POST" }, z.object({ id: z.number() }));
    assert.deepEqual(sent, [[], ["Bearer token 1"], ["Bearer token 1", "Bearer token 2"]][changesAt - 1]);
    assert.equal("code" in answer && answer.code, changesAt === 1 ? "authentication_unavailable" : "unauthorized");
  }
});

test("an action is sent again with the same body, and a read is left to its own retry", async (t) => {
  const sent: string[] = [];
  const api = {
    getAccessToken: async () => "token",
    fetch: (async (_path: string, init: RequestInit) => {
      sent.push(`${init.method} ${String(init.body)}`);
      return sent.length === 1 ? Response.json({ error: { code: "busy" } }, { status: 503, headers: { "retry-after": "1" } }) : Response.json({ id: 1 });
    }) as typeof fetch,
  };
  const { result } = await skippingWaits(t, () => callSocialApi(api, "/api/x", { method: "POST", body: { key: "k" } }, z.object({ id: z.number() })));
  assert.deepEqual(result, { status: "ok", body: { id: 1 }, httpStatus: 200 });
  assert.deepEqual(sent, ['POST {"key":"k"}', 'POST {"key":"k"}']);

  sent.length = 0;
  const read = await callSocialApi(api, "/api/x", { method: "GET" }, z.object({ id: z.number() }));
  assert.equal(read.status === "refused" && read.code, "busy");
  assert.equal(sent.length, 1);
});

test("no repeat begins after the caller's time: a phone that slept through the wait, or a wait that lasts longer", async (t) => {
  for (const [sleptMs, withinMs, waits] of [[16_000, 15_000, 1], [0, 15_000, 2], [0, 900, 0]] as const) {
    let now = 0;
    let waited = 0;
    t.mock.method(Date, "now", () => now);
    t.mock.method(globalThis, "setTimeout", (end: () => void, ms: number) => {
      waited += 1;
      now += Math.max(ms, sleptMs);
      queueMicrotask(end);
      return 0;
    });
    const call = answers(BUSY);
    assert.equal(await whileBusy(call, { withinMs }), BUSY);
    assert.deepEqual([call.count, waited], [sleptMs ? 1 : waits + 1, waits]);
    t.mock.restoreAll();
  }
});
