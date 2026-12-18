import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { socialWalletPageSchema } from "@blast/core/modules/social/contracts/wallet-page.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createSocialWalletPageRoute } from "./wallet-page-route.ts";

const ORIGIN = "https://blast.fun";
const ADDRESS = `0x${"3c".repeat(32)}`;
const NOW = 1_790_000_000_000;

function fakeDb(answer: (sql: string, params: readonly unknown[]) => readonly object[], log: string[]): () => ReadableDatabase {
  const db = {
    async read(sql: string, params: readonly unknown[] = []) {
      log.push(sql);
      return { rows: answer(sql, params), rowCount: 0 };
    },
  } as unknown as ReadableDatabase;
  return () => db;
}

function route(owner: Readonly<{ linked: boolean; callsign: string | null }>, chainLog: string[]) {
  const unused = () => { throw new Error("The kit should not reach the primary."); };
  return createSocialWalletPageRoute({
    kit: createSocialRouteKit({
      expectedOrigin: ORIGIN,
      verifyAccessToken: async () => { throw new Error("The route is anonymous."); },
      accounts: { resolve: unused, resolveWallet: async () => null },
      limiter: new MemoryRateLimiter(),
      tradingVisible: () => true,
      primary: unused,
      metricSampleRate: 0,
    }),
    identity: fakeDb((_sql, params) => {
      assert.deepEqual(params, [ADDRESS]);
      return [owner];
    }, []),
    chain: fakeDb((sql) => sql.includes("chain_read_v1.watermark")
      ? [{ owner: ADDRESS, status: "ready", checkpoint: "80001", timestamp_ms: String(NOW), coin_type: null, balance: null }]
      : [], chainLog),
    now: () => NOW,
  });
}

const read = (address: string, routes: ReturnType<typeof route>) =>
  routes.GET(new Request(`${ORIGIN}/api/social/wallets/${address}`), testClient());

test("an address an account names answers only its callsign, without reading chain figures", async () => {
  const chain: string[] = [];
  const response = await read(ADDRESS, route({ linked: true, callsign: "kai" }, chain));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { address: ADDRESS, callsign: "kai", pnl: null });
  assert.deepEqual(chain, []);
});

test("an address a private or unshared account holds is refused without naming the account", async () => {
  const chain: string[] = [];
  const response = await read(ADDRESS, route({ linked: true, callsign: null }, chain));
  const body = await response.json() as { error: { code: string } };
  assert.equal(response.status, 403);
  assert.equal(body.error.code, "portfolio_private");
  assert.doesNotMatch(JSON.stringify(body), /kai|account/i);
  assert.deepEqual(chain, []);
});

test("an unlinked address answers its PnL from the indexer's holder balances, cached publicly", async () => {
  const chain: string[] = [];
  const response = await read(ADDRESS, route({ linked: false, callsign: null }, chain));
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.match(response.headers.get("cache-control") ?? "", /public/);
  const page = socialWalletPageSchema.parse(body);
  assert.equal(page.callsign, null);
  assert.ok(chain[0]?.includes("chain_read_v1.coin_balances"), "holdings come from every owner's balances, not linked wallets only");
  assert.ok(!chain.some((sql) => sql.includes("wallet_balances")));
});

test("anything other than a whole address is an invalid parameter", async () => {
  const routes = route({ linked: false, callsign: null }, []);
  for (const address of ["0x3c", "kai", `0x${"zz".repeat(32)}`]) {
    const response = await read(address, routes);
    assert.equal(response.status, 400, address);
  }
});
