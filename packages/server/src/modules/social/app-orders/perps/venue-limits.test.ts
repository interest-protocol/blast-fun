import assert from "node:assert/strict";
import test from "node:test";

import type { SharedPublicRead } from "../../read-cache.ts";
import { takeTogether, type TakeTogether } from "./shared-budget.ts";
import { atMost, inTurns, patience, restAfterFailure, sharedVenueRead, waitPlaces, within, withinBudget } from "./venue-limits.ts";

test("a venue gets only so many requests in a while, and the next ones fail here", async () => {
  let ms = 0;
  let asked = 0;
  const read = withinBudget((async () => { asked += 1; return new Response("ok"); }) as unknown as typeof fetch, { venue: "test", most: 2, windowMs: 1_000 }, () => ms);
  await read("https://example.test");
  ms = 500;
  await read("https://example.test");
  await assert.rejects(read("https://example.test"), { name: "VenueBusyError" });
  ms = 1_000;
  await read("https://example.test");
  await assert.rejects(read("https://example.test"), { name: "VenueBusyError" });
  assert.equal(asked, 3);
});

test("the count of all processes decides, and a process keeps to its own part when that can't be asked", async () => {
  let [ms, asked] = [0, 0];
  let together: Awaited<ReturnType<TakeTogether>> = true;
  const read = withinBudget((async () => { asked += 1; return new Response("ok"); }) as unknown as typeof fetch, { venue: "test", most: 2, windowMs: 1_000 }, () => ms, async () => together);
  const go = () => read("https://example.test");
  const refused = () => assert.rejects(go(), { name: "VenueBusyError" });
  for (let turn = 0; turn < 3; turn += 1) await go();
  together = false;
  await refused();
  // A late answer changes nothing for the next one.
  together = "late";
  await refused();
  together = true;
  await go();
  // What it sent before counts for its own part too, and that holds one window longer than the count was away.
  together = "away";
  await refused();
  ms = 999;
  together = true;
  await refused();
  ms = 1_000;
  for (let turn = 0; turn < 3; turn += 1) await go();
  assert.equal(asked, 7);
});

test("a late shared refusal sends nothing even with local room, and a fresh grant still works", async () => {
  const budget = { venue: "test", most: 1, windowMs: 1_000 };
  const pending = Promise.withResolvers<number>();
  let asked = 0;
  let next = pending.promise;
  const together = takeTogether({ execute: () => next }, "test", budget);
  const read = withinBudget((async () => { asked += 1; return new Response("ok"); }) as unknown as typeof fetch, budget, Date.now, together);
  const holds = setInterval(() => undefined, 1_000);
  try {
    await assert.rejects(read("https://example.test"), { name: "VenueBusyError" });
  } finally {
    pending.resolve(0);
    clearInterval(holds);
  }
  assert.equal(asked, 0);
  next = Promise.resolve(1);
  await read("https://example.test");
  assert.equal(asked, 1);
});

test("a shared count distinguishes a refusal, an outage and a slow reply", async () => {
  const budget = { venue: "test", most: 2, windowMs: 1_000 };
  const take = (execute: () => Promise<unknown>) => takeTogether({ execute }, "test", budget)();
  assert.equal(await take(async () => { throw new Error("away"); }), "away");
  assert.equal(await take(async () => 1), true);
  assert.equal(await take(async () => 0), false);
  const holds = setInterval(() => undefined, 1_000);
  assert.equal(await take(() => new Promise(() => undefined)), "late");
  clearInterval(holds);
});

test("a read that failed isn't tried again for a while, and other reads are", async () => {
  let ms = 0;
  const asked: string[] = [];
  const rest = restAfterFailure(1_000, () => ms);
  const read = (key: string, fails: boolean) => rest(key, async () => { asked.push(key); if (fails) throw new Error("away"); return key; })();
  await assert.rejects(read("a", true), /away/);
  await assert.rejects(read("a", false), { name: "VenueBusyError" });
  assert.equal(await read("b", false), "b");
  ms = 1_000;
  assert.equal(await read("a", false), "a");
  assert.deepEqual(asked, ["a", "b", "a"]);
});

test("a long list goes in turns and keeps its order", async () => {
  let [running, most] = [0, 0];
  const found = await inTurns([3, 1, 2, 5, 4], 2, async (item) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    return item * 2;
  });
  assert.deepEqual([found, most], [[6, 2, 4, 10, 8], 2]);
});

test("nobody waits long for a slow read, and one that is in time is as it was", async () => {
  assert.equal(await within(1_000, Promise.resolve("a")), "a");
  await assert.rejects(within(1_000, Promise.reject(new Error("away"))), /away/);
  await assert.rejects(within(5, new Promise(() => undefined)), { name: "VenueBusyError" });
});

test("a slow read holds people only while it is young, whoever began it, and a new read is waited for again", async () => {
  let ms = 0;
  const inTime = patience(300, () => ms);
  const slow = inTime.timed("a", () => new Promise<string>(() => undefined))();
  ms = 300;
  const began = performance.now();
  await Promise.all(Array.from({ length: 50 }, () => assert.rejects(inTime.wait("a", slow), { name: "VenueBusyError" })));
  assert.ok(performance.now() - began < 200, "fifty who come late don't wait");
  const next = (key: string) => inTime.wait(key, inTime.timed(key, () => new Promise((resolve) => setTimeout(resolve, 5, key)))());
  assert.equal(await next("b"), "b");
  assert.equal(await inTime.wait("a", Promise.resolve("ready")), "ready");
  assert.equal(await next("a"), "a");
});

test("only so many reads of a venue run at a time, and a place comes back however a read ends", async () => {
  const gate = atMost(2, { venue: "test", kind: "history" });
  const ends: ((failed?: Error) => void)[] = [];
  const work = () => gate(() => new Promise<void>((resolve, reject) => { ends.push((failed) => (failed ? reject(failed) : resolve())); }));
  const [first, second] = [work(), work()];
  await assert.rejects(work(), { name: "VenueBusyError" });
  ends[0]!(new Error("away"));
  await assert.rejects(first, /away/);
  const third = work();
  ends[1]!();
  ends[2]!();
  await Promise.all([second, third]);
  assert.equal(ends.length, 3);
});

test("while a failed read rests, what another server read is found, at two looks a second at most", async () => {
  let ms = 0;
  let there: Readonly<{ readAtMs: number; value: string }> | null = null;
  let [looks, tries, loads] = [0, 0, 0];
  const shared: SharedPublicRead = Object.assign(<T>(_key: string, load: () => Promise<T>) => { tries += 1; return load(); }, { peek: async <T>() => { looks += 1; return there as T | null; } });
  const read = sharedVenueRead({ rest: restAfterFailure(2_000, () => ms), shared, key: "book", ttlMs: 2_000, now: () => ms, load: async (): Promise<string> => { loads += 1; throw new Error("away"); } });
  let atMs = Number.NaN;
  const ask = () => read((readAtMs) => { atMs = readAtMs; });
  await assert.rejects(ask(), /away/);
  for (ms = 10; ms < 1_000; ms += 10) await assert.rejects(ask(), { name: "VenueBusyError" });
  assert.deepEqual([looks, tries, loads], [1, 1, 1], "a look neither asks the venue nor holds up who does");
  there = { readAtMs: 990, value: "book" };
  assert.deepEqual([await ask(), atMs, loads], ["book", 990, 1]);
  await assert.rejects(ask(), /away/);
  assert.equal(tries, 2, "it rests no more");
});

test("an answer that is here needs no place, and few wait for one that isn't", async () => {
  const places = waitPlaces<"list" | "live">(3, 2, "test");
  const venue = Promise.withResolvers<string>();
  let asked = 0;
  const slow = () => { asked += 1; return venue.promise; };
  const waiting = [places("list", slow), places("list", slow)];
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(places("list", slow), { code: "service_unavailable" }, "two of a kind");
  waiting.push(places("live", slow));
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(places("live", slow), { code: "service_unavailable" }, "three together");
  assert.equal(asked, 5, "what a refused one began is there for the next");
  for (let i = 0; i < 20; i++) assert.equal(await places("list", async () => { await Promise.resolve(); return "held"; }), "held");
  await assert.rejects(places("list", async () => { throw new Error("no such market"); }), /no such market/, "an answer that is here may be a no");
  venue.resolve("read");
  assert.deepEqual(await Promise.all(waiting), ["read", "read", "read"]);
  assert.equal(await places("list", () => new Promise((resolve) => { setTimeout(resolve, 5, "read"); })), "read", "the places are free again");

  const away = Promise.withResolvers<string>();
  const failing = [places("list", () => away.promise), places("list", () => away.promise)];
  await new Promise((resolve) => setImmediate(resolve));
  const refused = places("list", () => away.promise);
  away.reject(new Error("away"));
  for (const one of [...failing, refused]) await assert.rejects(one);
});
