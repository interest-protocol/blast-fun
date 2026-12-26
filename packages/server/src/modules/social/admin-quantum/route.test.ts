import assert from "node:assert/strict";
import test from "node:test";

import type { CoinPublisher } from "./publisher.ts";
import { createAdminQuantumMarkRoute } from "./route.ts";

const url = "https://backend.test/api/admin/quantum-mark";
const headers = { "Content-Type": "application/json" };
const coin = `0x${"cd".repeat(32)}::meme::MEME`;
const noDatabase = () => { throw new Error("Database must not be reached"); };
const routeWith = (publisherOf: () => Promise<CoinPublisher>, fromBlast = false) => createAdminQuantumMarkRoute(noDatabase, publisherOf, async () => fromBlast);
const post = (body: unknown) => new Request(url, { method: "POST", headers, body: JSON.stringify(body) });

test("a bad request never reaches the chain or the database", async () => {
  const route = routeWith(() => { throw new Error("Chain must not be reached"); });
  for (const body of [
    null, [], {},
    { target: coin, marked: true },
    { target: coin, marked: true, reason: "   " },
    { target: coin, marked: true, reason: "two\nlines" },
    { target: coin, marked: true, reason: "x".repeat(501) },
    { target: coin, marked: "true", reason: "x" },
    { target: "not-a-type", marked: true, reason: "x" },
    { target: coin, marked: true, reason: "x", publish_digest: "mine" },
  ]) {
    const response = await route(post(body));
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await route(new Request(url, { method: "POST", body: "{}" }))).status, 415);
  assert.equal((await route(new Request(url, { method: "DELETE" }))).status, 405);
});

test("a coin launched on Blast is refused before the chain is asked", async () => {
  const response = await routeWith(() => { throw new Error("Chain must not be reached"); }, true)(post({ target: coin, marked: true, reason: "Jose asked" }));
  assert.equal(response.status, 409);
});

test("the chain's no, and its silence, change nothing", async () => {
  for (const [publisherOf, status, code] of [
    [async () => ({ status: "ordinary" }), 422, "NOT_QUANTUM"],
    [async () => ({ status: "unknown_coin" }), 404, "not_found"],
    [async () => { throw new Error("timed out"); }, 503, "CHAIN_UNAVAILABLE"],
  ] as const satisfies readonly (readonly [() => Promise<CoinPublisher>, number, string])[]) {
    const response = await routeWith(publisherOf)(post({ target: coin, marked: true, reason: "Jose asked" }));
    assert.equal(response.status, status);
    assert.equal((await response.json() as { error: { code: string } }).error.code, code);
  }
});

test("a database failure is a fixed 503", async () => {
  const response = await routeWith(async () => ({ status: "quantum", digest: "x" }))(post({ target: coin, marked: true, reason: "Jose asked" }));
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /Database must not be reached/);
});
