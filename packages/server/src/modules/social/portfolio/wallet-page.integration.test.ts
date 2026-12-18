import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import test from "node:test";

import type { Pool } from "pg";

import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { seedTradeReceipts, urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { socialWalletPageSchema, type SocialWalletPage } from "@blast/core/modules/social/contracts/wallet-page.ts";
import { FEED_STORY_PRESALES, FEED_STORY_WALLETS, seedFeedStory } from "../../../../../core/test/fixtures/modules/social/feed/feed-story.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { createSocialWalletPageRoute } from "./wallet-page-route.ts";
import { hex } from "../../../../../core/test/kit.ts";

/**
 * `GET /api/social/wallets/{address}` over the feed story, on real tables: ownership read as the web
 * role, figures as the replica role, through the `chain_read_v1` views the route reads.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 6, statementTimeoutMs: 5_000 };
const NOW = Date.now();
const W = FEED_STORY_WALLETS;
const AGED_COIN = `${FEED_STORY_PRESALES.migratedLongAgo}::coin::AGED`;
/** A wallet no account holds. */
const STRANGER = hex("5a5a");
const RECEIPTS = 100_000;

async function withRoute(run: (read: (address: string) => Promise<Response>, admin: Pool) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  await seedFeedStory(admin, { nowMs: NOW });
  await seedChainRead(admin, {
    // The stranger bought 1,000 AGED for $300 and holds them; they trade at $0.50.
    activity: [{
      checkpoint: 80_001, tx_slot: 0, event_slot: 1, part: 0, timestamp_ms: NOW - 60_000, digest: "Wb1".padEnd(44, "1"),
      kind: "trade_buy", product: "market", actor: STRANGER, tx_sender: STRANGER, presale_id: FEED_STORY_PRESALES.migratedLongAgo,
      coin_type: AGED_COIN, quote_type: PORTFOLIO_COIN_TYPES.usdc, quote_amount: "300000000", coin_amount: "1000000000000", quote_refund: null,
      usd_value: "300", usd_price_as_of_ms: NOW - 60_000, venue: "cetus", participants_after: null, total_commitments_after: null,
    }],
    coin_balances: [{ coin_type: AGED_COIN, owner: STRANGER, balance: "1000000000000", updated_checkpoint: 80_001 }],
    prices: [
      { coin_type: PORTFOLIO_COIN_TYPES.usdc, usd_price: "1", as_of_ms: NOW - 10_000, source: "pyth" },
      { coin_type: AGED_COIN, usd_price: "0.5", as_of_ms: NOW - 10_000, source: "pool" },
    ],
  });
  await seedTradeReceipts(admin, RECEIPTS);
  await admin.query("INSERT INTO blast_infra_fixture.checkpoint_headers (checkpoint, timestamp_ms) VALUES ($1, $2)", [RECEIPTS, NOW - 2_000]);
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "wallet-page-web");
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), POOL, "wallet-page-replica");
  try {
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: async () => { throw new Error("The route is anonymous."); },
      limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "wallet-page-pepper-0123456789abcdef" }),
      accounts: new PostgresSocialAccounts(() => web),
      primary: () => web,
    });
    const webDb = autocommitReader(web, "social", { prepare: true });
    const replicaDb = autocommitReader(replica, "social", { prepare: true });
    const route = createSocialWalletPageRoute({ kit, identity: () => webDb, chain: () => replicaDb });
    await run((address) => route.GET(new Request(`${ORIGIN}/api/social/wallets/${address}`, { headers: { "x-forwarded-for": "203.0.113.9" } }), testClient("203.0.113.9")), admin);
  } finally {
    await Promise.all([admin.end(), web.end(), replica.end()]);
    await database.drop();
  }
}

async function page(response: Response): Promise<SocialWalletPage> {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return socialWalletPageSchema.parse(body);
}

async function refusal(response: Response): Promise<string> {
  const body = await response.json() as { error: { code: string } };
  assert.equal(response.status, 403, JSON.stringify(body));
  assert.equal(response.headers.get("cache-control"), "no-store");
  return body.error.code;
}

test("a wallet no account holds reads its PnL at the receipts' checkpoint, even while the market is ahead", { skip }, () =>
  withRoute(async (read, admin) => {
    const figures = (await page(await read(STRANGER))).pnl;
    assert.ok(figures);
    assert.deepEqual(figures.totals, { total_usd: "200.00", unrealized_usd: "200.00", realized_usd: "0.00" });
    assert.deepEqual(figures.assets.map((asset) => asset.coin_type), [AGED_COIN]);

    // The market moves on and the receipts trail it: the wallet did not change, so the figures hold.
    await admin.query("UPDATE public.watermarks SET checkpoint_hi_inclusive = $1 WHERE pipeline = 'market'", [RECEIPTS + 50]);
    assert.deepEqual((await page(await read(STRANGER))).pnl?.totals, figures.totals);

    // The wallet changed after the receipts' checkpoint: no figure until they catch up.
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET updated_checkpoint = $1 WHERE owner = $2", [RECEIPTS + 10, STRANGER]);
    const syncing = (await page(await read(STRANGER))).pnl;
    assert.notEqual(syncing?.wallet_sync.status, "ready");
    assert.equal(syncing?.totals.total_usd, null);

    // Receipts more than two minutes old are stale.
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET updated_checkpoint = 80001 WHERE owner = $1", [STRANGER]);
    await admin.query("UPDATE blast_infra_fixture.checkpoint_headers SET timestamp_ms = $1 WHERE checkpoint = $2", [NOW - 121_000, RECEIPTS]);
    assert.equal((await page(await read(STRANGER))).pnl?.wallet_sync.status, "stale");
  }));

test("a held address answers its public callsign or a refusal that names no account", { skip }, () =>
  withRoute(async (read) => {
    // Kai is public and sharing: only the callsign, no figures.
    assert.deepEqual(await page(await read(W.kai)), { address: W.kai, callsign: "kai", pnl: null });
    // Ghost is private; Late is public but not sharing. Both are refused the same way.
    for (const address of [W.ghost, W.late]) {
      const response = await read(address);
      const text = await response.clone().text();
      assert.equal(await refusal(response), "portfolio_private");
      assert.doesNotMatch(text, /ghost|late_one/i);
    }
  }));
