import assert from "node:assert/strict";
import test from "node:test";

import { FIXTURE_ALPHA_THESES, FIXTURE_LAUNCH_ALPHA } from "../../../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";
import { evidenceLink } from "./evidence-link.ts";
import { readLaunchTheses } from "./theses-client.ts";

const PROVENANCE = { source: "replica", network: "mainnet", deployment: "5".repeat(64), checkpoint: 9, timestampMs: 1, observedAt: 2, lagMs: 1 } as const;
const data = { items: FIXTURE_ALPHA_THESES.theses, nextCursor: "next" };
const answer = (theses: unknown, launchId = FIXTURE_LAUNCH_ALPHA) => Response.json({ launchId, theses });

test("a launch's theses are read privately, page by page, a late source's too", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const responses = [
    answer({ state: "available", data, provenance: PROVENANCE }),
    answer({ state: "stale", data, provenance: PROVENANCE, reason: "replica-lag" }),
    answer({ state: "empty", provenance: PROVENANCE }),
  ];
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return responses.shift();
  }) as typeof fetch;
  assert.deepEqual(await readLaunchTheses(FIXTURE_LAUNCH_ALPHA, null, { fetcher }), data);
  assert.deepEqual(await readLaunchTheses(FIXTURE_LAUNCH_ALPHA, "a+b/c", { fetcher, limit: 50 }), data);
  assert.deepEqual(await readLaunchTheses(FIXTURE_LAUNCH_ALPHA, null, { fetcher }), { items: [], nextCursor: null });
  assert.equal(calls[0].init?.cache, "no-store");
  assert.deepEqual(calls.slice(0, 2).map(({ url }) => url), [
    `/api/launchpad/theses?launchId=${FIXTURE_LAUNCH_ALPHA}&authors=1`,
    `/api/launchpad/theses?launchId=${FIXTURE_LAUNCH_ALPHA}&cursor=a%2Bb%2Fc&limit=50&authors=1`,
  ]);
});

test("a refused, unavailable, broken or foreign answer is a failure, never an empty list", async () => {
  for (const response of [
    Response.json({ error: { code: "LAUNCHPAD_CURSOR_INVALID", message: "x" } }, { status: 400 }),
    new Response("oops", { status: 500 }),
    answer({ state: "unavailable", reason: "social-unavailable" }),
    answer({ state: "available", data: { items: [{ ...FIXTURE_ALPHA_THESES.theses[0], body: "safe \u202E text" }], nextCursor: null }, provenance: PROVENANCE }),
    answer({ state: "empty", provenance: PROVENANCE }, "0x1"),
  ]) await assert.rejects(readLaunchTheses(FIXTURE_LAUNCH_ALPHA, null, { fetcher: async () => response }));
});

test("an evidence link is shown only as an https link without credentials, by its host", () => {
  assert.deepEqual(evidenceLink("https://example.com/alpha-thread?x=1"), { href: "https://example.com/alpha-thread?x=1", text: "example.com/alpha-thread?x=1" });
  assert.equal(evidenceLink(`https://example.com/${"a".repeat(80)}`)?.text.length, 60);
  for (const unsafe of ["javascript:alert(1)", "http://example.com/", "https://user:pw@example.com/", "data:text/html,x", "//example.com", "not a url"]) {
    assert.equal(evidenceLink(unsafe), null, unsafe);
  }
});
