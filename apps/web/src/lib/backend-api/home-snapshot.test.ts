import assert from "node:assert/strict";
import { test } from "node:test";

import { homeSnapshot } from "./home-snapshot.ts";
import { readPrivateBackendPage } from "./private-page-read.ts";

const request = new Headers({ cookie: "test=1", authorization: "test", "x-vercel-forwarded-for": "192.0.2.1" });
const finish = (task: () => Promise<void>) => { void task(); };
const policy = "public, s-maxage=6, stale-while-revalidate=20";

function fixture(headers: Record<string, string>) {
  let count = 0;
  let time = 0;
  const read = homeSnapshot(async (signal, source) => {
    const response = await readPrivateBackendPage("/api/social/home", source, signal);
    const value = Number(await response.text());
    return value || null;
  }, () => time, async (req) => {
    assert.deepEqual([...req.headers], [["x-vercel-forwarded-for", "192.0.2.1"]]);
    return new Response(String(++count), { headers });
  });
  return { read: (ms: number, visitor = request) => { time = ms; return read(visitor, finish); }, calls: () => count };
}

test("renders share one anonymous load, respect Age and revalidate a stale result once", async () => {
  const page = fixture({ "cache-control": policy, age: "2", vary: "Accept-Encoding" });
  assert.deepEqual(await Promise.all([page.read(0), page.read(1)]), [1, 1]);
  assert.equal(await page.read(3999), 1);
  assert.equal(page.calls(), 1);
  assert.deepEqual(await Promise.all([page.read(4000), page.read(4001)]), [1, 1]);
  assert.equal(await page.read(24000), 2);
  assert.equal(page.calls(), 2);
});

test("never retain a private response, cookie, unrecognized policy or variant", async () => {
  for (const headers of [
    { "cache-control": "private, no-store" }, { "cache-control": "no-store" },
    { "cache-control": policy, "set-cookie": "x=1" }, { "cache-control": policy, vary: "Cookie" },
    { "cache-control": policy + ", no-cache" },
  ] as Record<string, string>[]) {
    const page = fixture(headers);
    const visitor = new Headers({ "x-vercel-forwarded-for": "192.0.2.2" });
    assert.deepEqual(await Promise.all([page.read(0), page.read(0, visitor)]), [1, null]);
    assert.equal(await page.read(1), 2);
  }
});

test("the public response expires even if the previous refresh failed", async () => {
  let now = 0;
  let loads = 0;
  const tasks: Array<() => Promise<void>> = [];
  const read = homeSnapshot(async (signal, source) => {
    const result = await readPrivateBackendPage("/api/social/home", source, signal);
    return result.text();
  }, () => now, async () => {
    if (++loads > 1) throw new Error("offline");
    return new Response("snapshot", { headers: { "cache-control": policy } });
  });
  const load = () => read(request, (task) => tasks.push(task));
  assert.equal(await load(), "snapshot");
  now = 6000;
  assert.equal(await load(), "snapshot");
  await Promise.all(tasks.map((task) => task()));
  now = 26000;
  await assert.rejects(load(), /offline/);
});
