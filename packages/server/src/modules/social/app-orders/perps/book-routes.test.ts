import assert from "node:assert/strict";
import test from "node:test";

import { appMarketFundingSchema, appOrderBookSchema } from "@blast/core/modules/social/contracts/app-perps-orders.ts";

import type { SharedPublicRead } from "../../read-cache.ts";
import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import type { AftermathApi } from "./aftermath/api.ts";
import { createPerpsBookRoutes, type PerpsBookRoutes } from "./book-routes.ts";
import { VENUE_WAITERS } from "./venue-limits.ts";

const MARKET = `0x${"a9".repeat(32)}`;
const NOW = 1_798_415_066_160;
const kit = { route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) => handler({ request, json: (body: unknown) => Response.json(body) } as SocialRequestContext) } as unknown as SocialRouteKit;

function world(on = true, change: Partial<AftermathApi> = {}, shared?: SharedPublicRead) {
  const asked: string[] = [];
  const say = <Value>(name: string, value: Value) => async () => { asked.push(name); return value; };
  let ms = NOW;
  const api = { marketFunding: say("rates", []), candles: say("candles", []), book: say("book", { bids: [{ price: 1, size: 1 }], asks: [] }), ...change } as unknown as AftermathApi;
  const routes = createPerpsBookRoutes({ kit, venue: () => (on ? { api, has: (key) => key === `aftermath:${MARKET}`, shared } : null), now: () => ms });
  const get = async (route: keyof PerpsBookRoutes, path: string) => (await (routes[route] as unknown as (request: Request) => Promise<Response>)(new Request(`https://blast.fun/api/social/app/perps/markets/${path}`))).json();
  return { asked, get, later: (by: number) => { ms += by; } };
}

test("one book for everyone who looks, and a new one after a second", async () => {
  const { asked, get, later } = world();
  const path = `aftermath%3A${MARKET}/book?levels=5`;
  const [first] = await Promise.all([get("book", path), get("book", path)]);
  assert.deepEqual([appOrderBookSchema.parse(first).market_id, asked], [`aftermath:${MARKET}`, ["book"]]);
  later(6_000);
  assert.equal(appOrderBookSchema.parse(await get("book", path)).at_ms, NOW + 6_000);
  assert.deepEqual(asked, ["book", "book"]);
});

test("a market's funding is read once for each range", async () => {
  const { asked, get } = world();
  appMarketFundingSchema.parse(await get("funding", `aftermath:${MARKET}/funding`));
  await get("funding", `aftermath:${MARKET}/funding?range=1d`);
  assert.deepEqual(asked, ["rates", "candles"]);
  await get("funding", `aftermath:${MARKET}/funding?range=7d`);
  assert.equal(asked.length, 4);
});

test("a market that the app doesn't list, a wrong question and a switched off venue never reach Aftermath", async () => {
  const { asked, get } = world();
  await assert.rejects(get("book", `aftermath:0x${"bb".repeat(32)}/book`), { code: "not_found" });
  await assert.rejects(get("book", `parchment:${MARKET}/book`), { code: "invalid_parameter" });
  await assert.rejects(get("book", `aftermath:${MARKET}/book?levels=51`), { code: "invalid_parameter" });
  await assert.rejects(get("funding", `aftermath:${MARKET}/funding?range=2d`), { code: "invalid_parameter" });
  const off = world(false);
  await assert.rejects(off.get("book", `aftermath:${MARKET}/book`), { code: "service_unavailable" });
  assert.deepEqual([asked, off.asked], [[], []]);
});

test("one book is worked out for every depth, and a venue that is away costs the shared tier nothing", async () => {
  const kept: unknown[] = [];
  const keep: SharedPublicRead = async (_key, load) => { const value = await load(); kept.push(value); return value; };
  const levels = Array.from({ length: 60 }, (_, place) => ({ price: 1 + place, size: 1 }));
  const { get } = world(true, { book: async () => ({ bids: [], asks: levels }) } as unknown as Partial<AftermathApi>, keep);
  const depth = async (most: number) => appOrderBookSchema.parse(await get("book", `aftermath:${MARKET}/book?levels=${most}`)).asks;
  const [few, many] = [await depth(2), await depth(50)];
  assert.deepEqual([few, many.length, kept.length], [many.slice(0, 2), 50, 1]);

  let asked = 0;
  const away = world(true, { book: async () => { throw new Error("away"); } }, async (_key, load) => { asked += 1; return load(); });
  for (let time = 0; time < 5; time += 1) await assert.rejects(away.get("book", `aftermath:${MARKET}/book`));
  assert.equal(asked, 1);
});

test("a book that another server read is shown while this one's last read rests", async () => {
  let asked = 0;
  let kept: unknown = null;
  const good = world(true, {}, async (_key, load) => { const value = await load(); kept = value; return value; });
  const away = world(true, { book: async () => { asked += 1; throw new Error("away"); } }, Object.assign(<T>(_key: string, load: () => Promise<T>) => load(), { peek: async <T>() => kept as T | null }));
  const path = `aftermath:${MARKET}/book`;
  await assert.rejects(away.get("book", path));
  await good.get("book", path);
  away.later(500);
  assert.equal(appOrderBookSchema.parse(await away.get("book", path)).at_ms, NOW);
  assert.equal(asked, 1);
});

test("a few people at most wait for a book that is slow, and one that is there is given to all", async () => {
  let slow = false;
  const { get, later } = world(true, { book: () => (slow ? new Promise(() => undefined) : Promise.resolve({ bids: [{ price: 1, size: 1 }], asks: [] })) } as unknown as Partial<AftermathApi>);
  const path = `aftermath:${MARKET}/book`;
  await get("book", path);
  slow = true;
  later(2_000);
  assert.equal((await Promise.all(Array.from({ length: 20 }, () => get("book", path)))).length, 20);
  const cold = world(true, { book: () => new Promise(() => undefined) } as unknown as Partial<AftermathApi>);
  const began = performance.now();
  const left = await Promise.all(Array.from({ length: 10 }, () => cold.get("book", path).then(() => "shown", () => Math.round((performance.now() - began) / 1_000))));
  assert.equal(left.filter((seconds) => seconds === 0).length, 10 - VENUE_WAITERS);
});

test("who finds no place to wait gets the book that another server just read", async () => {
  let looks = 0;
  const stored = { readAtMs: NOW, value: { market_id: `aftermath:${MARKET}`, bids: [], asks: [] } };
  const shared = Object.assign(<T>() => new Promise<T>(() => undefined), { peek: async <T>() => { looks += 1; await new Promise((resolve) => setTimeout(resolve, 5)); return stored as T; } });
  const { get } = world(true, {}, shared);
  const given = async () => (await Promise.allSettled(Array.from({ length: 16 }, () => get("book", `aftermath:${MARKET}/book`)))).filter(({ status }) => status === "fulfilled").length;
  const first = await given();
  assert.ok(first >= 2 && first < 16, "few wait for the first look");
  assert.deepEqual([await given(), looks], [16, 1], "what it found is there for all");
});

test("a book that wasn't there is found as soon as another server has it", async () => {
  let stored: unknown = null;
  const shared = Object.assign(<T>() => new Promise<T>(() => undefined), { peek: async <T>() => stored as T });
  const { get, later } = world(true, {}, shared);
  const refused = await Promise.allSettled(Array.from({ length: 6 }, () => get("book", `aftermath:${MARKET}/book`)));
  assert.ok(refused.every(({ status }) => status === "rejected"));
  stored = { readAtMs: NOW, value: { market_id: `aftermath:${MARKET}`, bids: [], asks: [] } };
  later(100);
  assert.ok(await get("book", `aftermath:${MARKET}/book`));
});
