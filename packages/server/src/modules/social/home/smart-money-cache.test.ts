import assert from "node:assert/strict";
import test from "node:test";
import { createReadCache, type SharedPublicRead } from "../read-cache.ts";
import type {
  SocialRequestContext,
  SocialRouteHandler,
} from "../route-kit/route.ts";
import {
  createSocialHomeRoutes,
  type SocialHomeRouteDependencies,
} from "./route.ts";

test("public rankings and first wallet pages share one freshness window across processes", async () => {
  let now = 100_000;
  let loads = 0;
  const data = new Map<string, { until: number; value: unknown }>();
  const shared: SharedPublicRead = async <T>(
    key: string,
    load: () => Promise<T>,
    ttl: number,
  ) => {
    assert.equal(ttl, 10_000);
    const cached = data.get(key);
    if (cached && cached.until > now) return cached.value as T;
    const value = await load();
    data.set(key, { value, until: now + ttl });
    return value;
  };
  function replica() {
    // Exercise the real route with a pass-through kit and empty public SQL page.
    const handler = createSocialHomeRoutes({
      kit: { route: (_: unknown, run: SocialRouteHandler) => run },
      now: () => now,
      database: () => ({
        read: async () => {
          loads++;
          return {
            rows: [
              {
                asOfMs: String(now),
                checkpoint: "1",
                wallets: [],
                trades: [],
                next: null,
              },
            ],
          };
        },
      }),
      ledgerDatabase: () => ({}),
      caches: { smartMoney: createReadCache(10_000, 128, () => now) },
      shared,
    } as unknown as SocialHomeRouteDependencies)
      .SMART_MONEY as unknown as SocialRouteHandler;
    return (query: string, hiddenKinds: string[] = []) =>
      handler({
        request: new Request(
          "https://blast.test/api/social/home/smart-money?" + query,
        ),
        hiddenKinds,
        json: (body: unknown) =>
          Response.json(body, {
            headers: { "cache-control": "public, s-maxage=10" },
          }),
      } as unknown as SocialRequestContext);
  }
  const a = replica(),
    b = replica();
  const wallet = "wallet=0x" + "1".repeat(64);
  await Promise.all([a(wallet), a(wallet + "&outcome=win")]);
  await a("leaderboard=1");
  assert.equal(loads, 2);
  now += 7000;
  const hot = await b(wallet);
  assert.equal(hot.headers.get("cache-control"), "public, s-maxage=3");
  assert.equal((await hot.json()).reuseUntilMs, 110_000);
  await b("leaderboard=1");
  assert.equal(loads, 2);
  await assert.rejects(b(wallet, ["trade_sell"]));
  await b(wallet + "&outcome=loss");
  assert.equal(loads, 3);
  now += 3001;
  await b(wallet);
  assert.equal(loads, 4);
  await a(wallet + "&before=123,1:2:3:4");
  await b(wallet + "&before=123,1:2:3:4");
  assert.equal(loads, 6);
});
