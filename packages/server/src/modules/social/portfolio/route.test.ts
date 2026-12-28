import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createSocialPortfolioRoute } from "./route.ts";

/** Signed in, owning the wallet it asks about, against a database that answers every read empty. */
function summaryRoute() {
  let readings = 0;
  const origin = "https://blast.fun";
  const accountId = "00000000-0000-4000-8000-000000000002";
  const address = `0x${"3c".repeat(32)}`;
  const statements: string[] = [];
  const db = { read: async (sql: string) => {
    statements.push(sql);
    return { rows: [] };
  } } as unknown as ReadableDatabase;
  const routes = createSocialPortfolioRoute({
    kit: createSocialRouteKit({
      expectedOrigin: origin,
      verifyAccessToken: async () => ({
        appId: "test", expiration: 2000, issuedAt: 1000, issuer: "privy.io", sessionId: "test", userId: "did:privy:portfolio-summary",
      }),
      accounts: {
        resolve: async () => ({
          account_id: accountId, kind: "new", callsign: "summary_test", display_name: null,
          avatar_url: null, x_handle: null, verified: false, onboarding: { shown: false, completed: false },
          privacy: "public", sharing_since_ms: null,
        }),
        resolveWallet: async () => null,
      },
      limiter: new MemoryRateLimiter(),
      tradingVisible: () => true,
      primary: (() => db) as never,
      metricSampleRate: 0,
    }),
    wallets: { wallets: async () => [{ address, kind: "embedded", linked_at_ms: 0 }] },
    activeWallet: async () => address,
    database: () => db,
    includeUtilityVestings: true,
    now: () => { readings += 1; return 1_700_000_000_000 + readings; },
  });
  return { origin, routes, clock: () => readings, address, statements };
}

test("a selected empty wallet needs just the snapshot, holdings and vesting reads", async () => {
  const { origin, routes, address, statements } = summaryRoute();
  const request = new Request(`${origin}/api/social/me/portfolio?view=summary&wallet=${address}`, { headers: { Authorization: "Bearer test" } });
  assert.equal((await routes.GET(request, testClient())).status, 200);
  assert.equal(statements.length, 3);
});

test("a summary asked for its move alone reads neither cost, vesting nor the 30-day line", async () => {
  const { origin, routes, statements } = summaryRoute();
  const request = new Request(`${origin}/api/social/me/portfolio?view=summary&parts=move`, { headers: { Authorization: "Bearer test" } });
  const response = await routes.GET(request, testClient());
  assert.equal(response.status, 200);
  const body = await response.json() as { unavailable: string[]; coin_summary: Record<string, unknown> };
  assert.deepEqual(["vesting", "trend"].map((part) => body.unavailable.includes(part)), [true, true]);
  assert.equal("move_24h" in body.coin_summary, true);
  assert.ok(statements.every((sql) => !/vesting|portfolio_snapshots/i.test(sql)));
});

test("the rolling move reaches the response only when the query asks for it", async () => {
  // Nothing else pins route.ts's reading of the parameter: deleting that line failed no test.
  for (const [query, present] of [["view=summary", false], ["view=summary&move_24h=1", true], ["view=summary&move_24h=true", false]] as const) {
    const { origin, routes } = summaryRoute();
    const request = new Request(`${origin}/api/social/me/portfolio?${query}`, { headers: { Authorization: "Bearer test" } });
    const response = await routes.GET(request, testClient());
    assert.equal(response.status, 200, query);
    const body = await response.json() as { coin_summary?: Record<string, unknown> };
    assert.equal("move_24h" in (body.coin_summary ?? {}), present, query);
  }
});

test("portfolio and holdings reject a wallet the signed-in account does not own", async () => {
  const origin = "https://blast.fun";
  const accountId = "00000000-0000-4000-8000-000000000001";
  const ownedAddress = `0x${"1a".repeat(32)}`;
  const outsideAddress = `0x${"2b".repeat(32)}`;
  const unused = () => { throw new Error("The route should refuse before reading holdings."); };
  const reads: string[] = [];
  const routes = createSocialPortfolioRoute({
    kit: createSocialRouteKit({
      expectedOrigin: origin,
      verifyAccessToken: async () => ({
        appId: "test", expiration: 2000, issuedAt: 1000, issuer: "privy.io", sessionId: "test", userId: "did:privy:portfolio-test",
      }),
      accounts: {
        resolve: async () => ({
          account_id: accountId, kind: "new", callsign: "portfolio_test", display_name: null,
          avatar_url: null, x_handle: null, verified: false, onboarding: { shown: false, completed: false },
          privacy: "public", sharing_since_ms: null,
        }),
        resolveWallet: async () => null,
      },
      limiter: new MemoryRateLimiter(),
      tradingVisible: () => true,
      primary: unused,
      metricSampleRate: 0,
    }),
    wallets: {
      async wallets(id) {
        reads.push("ownership");
        assert.equal(id, accountId);
        return [{ address: ownedAddress, kind: "embedded", linked_at_ms: 0 }];
      },
    },
    activeWallet: async () => { reads.push("active"); return outsideAddress; },
    database: unused,
  });
  for (const [route, suffix] of [[routes.GET, ""], [routes.COINS, "/coins"], [routes.POSITION, "/position"]] as const) {
    const request = new Request(`${origin}/api/social/me/portfolio${suffix}?wallet=${outsideAddress}&coin=0x2::sui::SUI`, {
      headers: { Authorization: "Bearer test" },
    });
    assert.equal((await route(request, testClient())).status, 404);
    assert.deepEqual(reads.splice(0), ["ownership"]);
    const active = new Request(request.url.replace(outsideAddress, "active"), request);
    assert.equal((await route(active, testClient())).status, 404);
    assert.deepEqual(reads.splice(0), ["active", "ownership"], "cold resolution can register an embedded wallet before checking ownership");
  }
  for (const query of ["", "?coin=not-a-coin", "?coin=0x2::sui::SUI&coin=0x2::sui::SUI"]) {
    const request = new Request(`${origin}/api/social/me/portfolio/position${query}`, { headers: { Authorization: "Bearer test" } });
    assert.equal((await routes.POSITION(request, testClient())).status, 400, query);
  }
});

test("a summary values the commitments and their comparison at one instant", async () => {
  // The response reports what a commitment is worth, and the rolling move re-values those same
  // positions to compare them against yesterday. Both must read the clock once, together: a quote
  // price 120,000 ms old when the first reading happens and stale by the second is reported at its
  // full worth and compared at zero, which on a $50,000 commitment is +100% on a wallet that moved
  // four cents. Two readings, not three --- one for the parts, one for both valuations.
  const { origin, routes, clock } = summaryRoute();
  const request = new Request(`${origin}/api/social/me/portfolio?view=summary&move_24h=1`, { headers: { Authorization: "Bearer test" } });
  const response = await routes.GET(request, testClient());
  assert.equal(response.status, 200);
  assert.equal(clock(), 2, "a third clock reading means the comparison is valuing at a different instant");
});
