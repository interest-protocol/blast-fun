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

test("repeated compression variants still describe one decoded public response", async () => {
  const page = fixture({ "cache-control": policy, vary: "Accept-Encoding, accept-encoding" });
  assert.equal(await page.read(0), 1);
  assert.equal(await page.read(1), 1);
});

test("never retain a private response, cookie, unrecognized policy or variant", async () => {
  for (const headers of [
    { "cache-control": "private, no-store" }, { "cache-control": "no-store" },
    { "cache-control": policy, "set-cookie": "x=1" }, { "cache-control": policy, vary: "Cookie" },
    { "cache-control": policy + ", no-cache" }, { "cache-control": policy, vary: "Accept-Encoding, Cookie" },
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

test("cold Home instances can reuse the same public cut without restarting its clock", async () => {
  let now = 0;
  let loads = 0;
  let stored: { value: string; fresh: number; expires: number } | undefined;
  const shared = {
    read: async () => stored,
    write: async (result: NonNullable<typeof stored>, ttl: number) => {
      assert.equal(ttl, 24);
      stored = result;
    },
  };
  const instance = () => homeSnapshot(async (signal, source) =>
    (await readPrivateBackendPage("/api/social/home", source, signal)).text(),
    () => now, async () => {
      loads++;
      if (loads > 1) throw new Error("offline");
      return new Response("leaders", { headers: { "cache-control": policy, age: "2" } });
    }, shared);
  const tasks: Array<() => Promise<void>> = [];
  const save = (task: () => Promise<void>) => tasks.push(task);
  assert.equal(await instance()(request, save), "leaders");
  await Promise.all(tasks.splice(0).map(task => task()));
  now = 3999;
  assert.equal(await instance()(request, save), "leaders");
  assert.equal(loads, 1);
  now = 4000;
  const cold = instance();
  assert.deepEqual(await Promise.all([cold(request, save), cold(request, save)]), ["leaders", "leaders"]);
  await Promise.all(tasks.splice(0).map(task => task()));
  assert.equal(loads, 2);
  now = 24000;
  await assert.rejects(instance()(request, save), /offline/);
});

test("a failed or stalled regional cache cannot block an origin read or retain no-store data", async () => {
  for (const read of [async () => { throw new Error("unavailable"); }, () => new Promise<undefined>(() => {})]) {
    let writes = 0;
    const load = homeSnapshot(async (signal, source) =>
      (await readPrivateBackendPage("/api/social/home", source, signal)).text(),
      Date.now, async () => new Response("request only", { headers: { "cache-control": "no-store" } }),
      { read, write: async () => { writes++; } });
    assert.deepEqual(await Promise.all([load(request, finish), load(request, finish)]), ["request only", null]);
    assert.equal(writes, 0);
  }
});
