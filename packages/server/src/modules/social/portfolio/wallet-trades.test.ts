import assert from "node:assert/strict";
import test from "node:test";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createWalletTradesRoute } from "./wallet-trades.ts";

const address = `0x${"3a".repeat(32)}`;
const origin = "https://blast.fun";
function setup(receipts = "100") {
  let visible = true;
  const reads: string[] = [];
  const unused = () => { throw new Error("No identity or primary reads"); };
  const chain = { async read(sql: string) {
    reads.push(sql);
    return { rows: sql.includes("chain_read_v1.watermark") ? [{ market: "105", receipts }] : [], rowCount: 0 };
  } } as unknown as ReadableDatabase;
  const handler = createWalletTradesRoute(createSocialRouteKit({
    expectedOrigin: origin, verifyAccessToken: unused, accounts: { resolve: unused, resolveWallet: unused },
    limiter: new MemoryRateLimiter(), tradingVisible: () => visible, primary: unused, metricSampleRate: 0,
  }), () => chain);
  return {
    reads, hide: () => { visible = false; },
    read: (query = "") => handler(new Request(`${origin}/api/social/wallets/${address}/trades${query}`), testClient("203.0.113.9")),
  };
}

test("a shared public read checks visibility before cache and never resolves an identity", async () => {
  const { reads, hide, read } = setup();
  const result = await Promise.all([read(), read()]);
  assert.deepEqual(result.map((r) => r.status), [200, 200]);
  assert.equal(reads.length, 2);
  hide();
  assert.equal((await read()).status, 404);
  assert.equal(reads.length, 2);
});

test("receipt lag cannot expose synthetic fees or vault operator fills beyond coverage", async () => {
  const { read, reads } = setup();
  const cursor = (m: number, r: number, cp: number) => `?before=${address}.${m}.${r}.123:${cp}:0:0:1`;
  assert.equal((await read(cursor(105, 100, 104))).status, 400);
  assert.equal((await read(cursor(105, 100, 100) + "&before=123")).status, 400);
  assert.equal(reads.length, 0);
  assert.equal((await read(cursor(105, 101, 100))).status, 400);
  assert.equal((await read(cursor(106, 100, 100))).status, 400);
  assert.equal(reads.length, 2);
  assert.equal((await setup("0").read()).status, 503);
});
