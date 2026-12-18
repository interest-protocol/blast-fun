import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { socialWalletPageSchema } from "@blast/core/modules/social/contracts/wallet-page.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import type { CoinsFullnode } from "@blast/server/modules/social/coins/wallet.ts";
import { createSocialWalletPageRoute } from "./wallet-page-route.ts";

const ORIGIN = "https://blast.fun";
const ADDRESS = `0x${"3c".repeat(32)}`;
const NOW = 1_790_000_000_000;

/** One balance per coin type; `listBalances` lists them, `getBalance` reads SUI and USDC exactly. */
function fullnode(balances: Readonly<Record<string, string>> | "down"): CoinsFullnode {
  return {
    async listBalances() {
      if (balances === "down") throw new Error("fullnode down");
      return { balances: Object.entries(balances).map(([coinType, balance]) => ({ coinType, balance })), hasNextPage: false, cursor: null };
    },
    async getBalance({ coinType }) {
      if (balances === "down") throw new Error("fullnode down");
      return { balance: { balance: balances[coinType] ?? "0" } };
    },
  };
}

function route(callsign: string | null, node: CoinsFullnode, reads: string[] = []) {
  const unused = () => { throw new Error("The kit should not reach the primary."); };
  const db = (answer: (sql: string) => readonly object[]) => {
    const value = { async read(sql: string) { reads.push(sql); return { rows: answer(sql), rowCount: 0 }; } } as unknown as ReadableDatabase;
    return () => value;
  };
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
    identity: db(() => callsign ? [{ callsign }] : []),
    // Holdings rows echo the fullnode balances the statement was given; every other read is empty.
    chain: db((sql) => sql.includes("jsonb_to_recordset($1::jsonb) AS b(coin_type") ? [{
      owner: ADDRESS, status: "ready", checkpoint: null, timestamp_ms: null, coin_type: PORTFOLIO_COIN_TYPES.sui, balance: "2500000000",
      name: "Sui", symbol: "SUI", decimals: 9, icon_url: null, presale_id: null, launch_id: null, verified_team: null,
      usd_price: "3", as_of_ms: String(NOW), missing_curve: false, price_unavailable: false,
    }] : sql.includes("blast_pnl_receipt_coverage) r")
      // PnL holdings with no receipts yet: stale, so the record is unknown rather than read.
      ? [{ owner: ADDRESS, status: "stale", checkpoint: null, timestamp_ms: null, coin_type: null, balance: null }]
      // The PnL period's boundary, before the market has one.
      : sql.includes("chain_read_v1.watermark") ? [{ first_checkpoint: "1", market_checkpoint: null, presale_checkpoint: null }]
      : []),
    fullnode: () => node,
    now: () => NOW,
  });
}

const read = (address: string, routes: ReturnType<typeof route>) =>
  routes.GET(new Request(`${ORIGIN}/api/social/wallets/${address}`), testClient());

test("every address answers its figures and holdings; a public, sharing account's adds only its callsign", async () => {
  for (const callsign of [null, "kai"]) {
    const reads: string[] = [];
    const response = await read(ADDRESS, route(callsign, fullnode({ [PORTFOLIO_COIN_TYPES.sui]: "2500000000" }), reads));
    const body: unknown = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.match(response.headers.get("cache-control") ?? "", /public/);
    const page = socialWalletPageSchema.parse(body);
    assert.equal(page.callsign, callsign);
    assert.deepEqual(page.coins?.map((coin) => [coin.symbol, coin.balance, coin.value_usd]), [["SUI", "2500000000", "7.50"]]);
    assert.ok(reads.some((sql) => sql.includes("chain_read_v1.coin_balances")), "PnL holdings come from every owner's balances");
    assert.ok(!reads.some((sql) => sql.includes("wallet_balances")));
  }
});

test("a fullnode failure leaves the holdings unknown and the rest of the page answering", async () => {
  const response = await read(ADDRESS, route(null, fullnode("down")));
  const page = socialWalletPageSchema.parse(await response.json());
  assert.equal(response.status, 200);
  assert.equal(page.coins, null);
});

test("anything other than a whole address is an invalid parameter", async () => {
  const routes = route(null, fullnode({}));
  for (const address of ["0x3c", "kai", `0x${"zz".repeat(32)}`]) {
    assert.equal((await read(address, routes)).status, 400, address);
  }
});
