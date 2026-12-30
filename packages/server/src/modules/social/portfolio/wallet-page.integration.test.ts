import { walletIntervalSchema, walletLaunchesSchema } from "@blast/core/modules/social/contracts/wallet-research.ts";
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
import { FEED_STORY_ACCOUNTS, FEED_STORY_PRESALES, FEED_STORY_WALLETS, seedFeedStory } from "../../../../../core/test/fixtures/modules/social/feed/feed-story.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { createWalletTradesRoute } from "./wallet-trades.ts";
import { walletTradesSchema, WALLET_TRADE_LIMIT } from "@blast/core/modules/social/contracts/wallet-trades.ts";
import { pnlReplaySchema } from "@blast/core/modules/social/contracts/pnl.ts";
import { publicReplayReader } from "./public-replay.ts";
import { createSocialWalletPageRoute } from "./wallet-page-route.ts";
import type { CoinsFullnode } from "@blast/server/modules/social/coins/wallet.ts";
import { readRecentHoldings } from "./wallet-holdings.ts";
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
/** A wallet no account holds that bought and later sold half. */
const TRADER = hex("5b5b");
/** A wallet no account holds and no Blast activity. */
const QUIET = hex("5c5c");
/** An address two accounts claim: it is named for neither, and held all the same. */
const CONTESTED = hex("5d5d");
const RECEIPTS = 100_000;

/** The fullnode's view: every address holds 2.5 SUI and 10 USDC, and the stranger its AGED too. */
const FULLNODE: CoinsFullnode = {
  async listBalances({ owner }) {
    const balances = [{ coinType: PORTFOLIO_COIN_TYPES.sui, balance: "2500000000" }, { coinType: PORTFOLIO_COIN_TYPES.usdc, balance: "10000000" }];
    if (owner === STRANGER) balances.push({ coinType: AGED_COIN, balance: "1000000000000" });
    return { balances, hasNextPage: false, cursor: null };
  },
  async getBalance({ coinType }) {
    return { balance: { balance: coinType === PORTFOLIO_COIN_TYPES.sui ? "2500000000" : "10000000" } };
  },
};

async function withRoute(run: (read: (address: string) => Promise<Response>, admin: Pool, trades: (address: string, search?: string) => Promise<Response>) => Promise<void>): Promise<void> {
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
    }, {
      checkpoint: 80_002, tx_slot: 0, event_slot: 1, part: 0, timestamp_ms: NOW - 50_000, digest: "Wb2".padEnd(44, "1"),
      kind: "trade_buy", product: "market", actor: TRADER, tx_sender: TRADER, presale_id: FEED_STORY_PRESALES.migratedLongAgo,
      coin_type: AGED_COIN, quote_type: PORTFOLIO_COIN_TYPES.usdc, quote_amount: "300000000", coin_amount: "1000000000000", quote_refund: null,
      usd_value: "300", usd_price_as_of_ms: NOW - 50_000, venue: "cetus", participants_after: null, total_commitments_after: null,
    }, {
      // Half sold for $250: $150 of basis out, $100 realized.
      checkpoint: 80_003, tx_slot: 0, event_slot: 1, part: 0, timestamp_ms: NOW - 40_000, digest: "Wb3".padEnd(44, "1"),
      kind: "trade_sell", product: "market", actor: TRADER, tx_sender: TRADER, presale_id: FEED_STORY_PRESALES.migratedLongAgo,
      coin_type: AGED_COIN, quote_type: PORTFOLIO_COIN_TYPES.usdc, quote_amount: "250000000", coin_amount: "500000000000", quote_refund: null,
      usd_value: "250", usd_price_as_of_ms: NOW - 40_000, venue: "cetus", participants_after: null, total_commitments_after: null,
    }],
    coin_balances: [
      { coin_type: AGED_COIN, owner: STRANGER, balance: "1000000000000", updated_checkpoint: 80_001 },
      { coin_type: AGED_COIN, owner: TRADER, balance: "500000000000", updated_checkpoint: 80_003 },
    ],
    prices: [
      { coin_type: PORTFOLIO_COIN_TYPES.usdc, usd_price: "1", as_of_ms: NOW - 10_000, source: "pyth" },
      { coin_type: AGED_COIN, usd_price: "0.5", as_of_ms: NOW - 10_000, source: "pool" },
      { coin_type: PORTFOLIO_COIN_TYPES.sui, usd_price: "3", as_of_ms: NOW - 10_000, source: "pyth" },
    ],
  });
  await seedTradeReceipts(admin, RECEIPTS);
  await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, now())", [CONTESTED, FEED_STORY_ACCOUNTS.kai]);
  // A Mission Control member claims the same address.
  await admin.query(
    `INSERT INTO mission_control_profiles (profile_id, privy_did, x_subject, sui_address, provider_wallet_reference, callsign, disclosure_version, disclosure_accepted_at)
     VALUES ('00000000-0000-4000-8000-00000000d0d0', 'did:privy:contested', 'x-contested', $1, 'ref-contested', 'contested', 'fixture-v1', now())`,
    [hex("9d0d0")],
  );
  await admin.query(`INSERT INTO social_accounts (account_id, profile_id, onboarded_at) VALUES ('00000000-0000-4000-8000-00000000d0d1', '00000000-0000-4000-8000-00000000d0d0', now())`);
  await admin.query(
    `INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
     VALUES ('00000000-0000-4000-8000-00000000d0d2', '00000000-0000-4000-8000-00000000d0d0', 'slush', $1, 'ref-d0d0', true, now())`,
    [CONTESTED],
  );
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
    const route = createSocialWalletPageRoute({ kit, identity: () => webDb, chain: () => replicaDb, fullnode: () => FULLNODE, replay: publicReplayReader("wallet", () => replicaDb) });
    const trades = createWalletTradesRoute(kit, () => replicaDb);
    await run((address) => route.GET(new Request(`${ORIGIN}/api/social/wallets/${address}`, { headers: { "x-forwarded-for": "203.0.113.9" } }), testClient("203.0.113.9")), admin,
      (address, search = "") => trades(new Request(`${ORIGIN}/api/social/wallets/${address}/trades${search}`), testClient("203.0.113.9")));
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


test("a wallet no account holds reads its PnL at the receipts' checkpoint, even while the market is ahead", { skip }, () =>
  withRoute(async (read, admin) => {
    const figures = (await page(await read(STRANGER))).pnl;
    assert.ok(figures);
    assert.deepEqual(figures.totals, { total_usd: "200.00", unrealized_usd: "200.00", realized_usd: "0.00" });
    assert.deepEqual(figures.assets.map((asset) => asset.coin_type), [AGED_COIN]);
    // Its card plays for anyone, up to the same figure. A coin it never held has nothing to play.
    const card = await read(STRANGER + "?replay=coin&trade=open&coin=" + encodeURIComponent(AGED_COIN));
    assert.match(card.headers.get("cache-control") ?? "", /^public, s-maxage=10$/);
    assert.equal(pnlReplaySchema.parse(await card.json()).points.at(-1)!.pnl_usd, 200);
    assert.equal((await read(STRANGER + "?replay=coin&trade=open&coin=" + encodeURIComponent(hex("9") + "::none::NONE"))).status, 404);

    // The market moves on and the receipts trail it: the wallet did not change, so the figures hold.
    await admin.query("UPDATE public.watermarks SET checkpoint_hi_inclusive = $1 WHERE pipeline = 'market'", [RECEIPTS + 50]);
    assert.deepEqual((await page(await read(STRANGER))).pnl?.totals, figures.totals);

    // The wallet changed after the receipts' checkpoint: no figure until they catch up.
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET updated_checkpoint = $1 WHERE owner = $2", [RECEIPTS + 10, STRANGER]);
    const syncing = (await page(await read(STRANGER))).pnl;
    assert.notEqual(syncing?.wallet_sync.status, "ready");
    assert.equal(syncing?.totals.total_usd, null);
    for (const replay of ["1m", "coin&trade=all&coin=" + encodeURIComponent(AGED_COIN)]) {
      assert.equal((await read(STRANGER + "?replay=" + replay)).status, 503, "no line that says it made nothing");
    }

    // A balance row gone after the cut (sold to zero, then deleted) leaves the receipts' holding unmatched: no figure.
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET updated_checkpoint = 80001 WHERE owner = $1", [STRANGER]);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE owner = $1", [STRANGER]);
    assert.equal((await page(await read(STRANGER))).pnl?.totals.total_usd, null);
    await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1, $2, $3, 80001)", [AGED_COIN, STRANGER, "1000000000000"]);

    // Receipts more than two minutes old are stale.
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET updated_checkpoint = 80001 WHERE owner = $1", [STRANGER]);
    await admin.query("UPDATE blast_infra_fixture.checkpoint_headers SET timestamp_ms = $1 WHERE checkpoint = $2", [NOW - 121_000, RECEIPTS]);
    assert.equal((await page(await read(STRANGER))).pnl?.wallet_sync.status, "stale");
  }));

test("a page that asks gets each coin's cost, and the coins somebody sent apart from it", { skip }, () =>
  withRoute(async (read, admin) => {
    const aged = async (search: string) => {
      const { basis_usd, basis_usd_exact, basis_complete, pnl_usd, received_atoms } = (await page(await read(STRANGER + search))).coins!.find((coin) => coin.coin_type === AGED_COIN)!;
      return [basis_usd, basis_usd_exact, basis_complete, pnl_usd, received_atoms];
    };
    const unknown = [null, undefined, false, null, undefined];
    const asked = "?research=page&received=1";
    assert.deepEqual(await aged("?research=page"), unknown, "a page that does not ask gets no new field");
    assert.deepEqual(await aged(asked), ["300.00", "300", true, "200.00", "0"]);
    const sui = (await page(await read(STRANGER + asked))).coins!.find((coin) => coin.symbol === "SUI")!;
    assert.deepEqual([sui.basis_complete, sui.received_atoms], [false, undefined], "a coin with no record is not called a gift");

    // The record knows 750 of the 1,000 held, as for a buy it has not reached yet: a cost of part of them, and no gift.
    await admin.query("UPDATE blast_infra_fixture.activity SET coin_amount = 750000000000 WHERE actor = $1", [STRANGER]);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received = 750000000000 WHERE owner = $1", [STRANGER]);
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance = 750000000000 WHERE owner = $1", [STRANGER]);
    assert.deepEqual(await aged(asked), ["300.00", undefined, false, null, undefined]);

    // The other 250 were sent: the 750 for $300 are worth $375.
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES ($1, $2, 80002, 7, $3, 'gift', NULL, 250000000000, 0, false)", [STRANGER, AGED_COIN, NOW - 50_000]);
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance = 1000000000000 WHERE owner = $1", [STRANGER]);
    assert.deepEqual(await aged(asked), ["300.00", "300", true, "75.00", "250000000000"]);

    // A wallet's first buy, before any record of it: nothing explains these coins yet.
    for (const [table, owner] of [["activity", "actor"], ["pnl_receipt_movements", "owner"], ["coin_balances", "owner"]]) {
      await admin.query(`DELETE FROM blast_infra_fixture.${table} WHERE ${owner} = $1`, [STRANGER]);
    }
    assert.deepEqual(await aged(asked), unknown, "a wallet without any record is not called a receiver");
  }));

test("a coin bought before the PnL period keeps its cost on the page, as in the portfolio", { skip }, () =>
  withRoute(async (read, admin) => {
    await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint = 80002");
    const { coins } = await page(await read(`${STRANGER}?research=page&received=1`));
    const aged = coins!.find((coin) => coin.coin_type === AGED_COIN)!;
    assert.deepEqual([aged.basis_usd, aged.basis_complete, aged.pnl_usd, aged.received_atoms], ["300.00", true, "200.00", "0"]);
  }));

test("every address shows what it holds; only a public, sharing account's wallet names it", { skip }, () =>
  withRoute(async (read, admin) => {
    const stranger = await page(await read(STRANGER));
    assert.deepEqual(stranger.coins?.map((coin) => [coin.symbol, coin.balance, coin.value_usd]), [
      // By value: $500 of AGED, $10 of USDC, $7.50 of SUI.
      ["AGED", "1000000000000", "500.00"], ["USDC", "10000000", "10.00"], ["SUI", "2500000000", "7.50"],
    ]);
    // Kai is public, sharing and shows its portfolio: named, with the same chain figures any wallet has.
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [FEED_STORY_ACCOUNTS.kai]);
    const kai = await page(await read(W.kai));
    assert.equal(kai.callsign, "kai");
    assert.ok(kai.pnl.totals && kai.coins?.length);
    // With its portfolio switched off, the account is not named beside its holdings.
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [FEED_STORY_ACCOUNTS.kai]);
    const off = await page(await read(W.kai));
    assert.equal(off.callsign, null);
    assert.equal(off.coins?.length, 2);
    // Ghost is private, Late public but not sharing, and two accounts claim the contested address:
    // each reads exactly like an address no account holds, figures and all, naming nobody.
    for (const address of [W.ghost, W.late, CONTESTED]) {
      const response = await read(address);
      const text = await response.clone().text();
      const answer = await page(response);
      assert.equal(answer.callsign, null);
      assert.equal(answer.coins?.length, 2);
      assert.doesNotMatch(text, /ghost|late_one|contested|kai/i);
    }
  }));

test("a wallet is named only with a callsign and from the time it is linked", { skip }, () =>
  withRoute(async (read, admin) => {
    const callsign = async () => (await page(await read(W.kai))).callsign;
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [FEED_STORY_ACCOUNTS.kai]);
    const { rows } = await admin.query<{ verified_at: Date }>("SELECT verified_at FROM social_account_wallets WHERE address = $1", [W.kai]);
    assert.equal(await callsign(), "kai");
    await admin.query("UPDATE social_account_wallets SET verified_at = now() + interval '1 day' WHERE address = $1", [W.kai]);
    assert.equal(await callsign(), null);
    await admin.query("UPDATE social_account_wallets SET verified_at = $2 WHERE address = $1", [W.kai, rows[0]!.verified_at]);
    assert.equal(await callsign(), "kai");
    // The schema gives every account a callsign; the read does not rely on it.
    await admin.query("ALTER TABLE social_accounts DROP CONSTRAINT social_accounts_profile_or_callsign");
    await admin.query("UPDATE social_accounts SET callsign = NULL WHERE account_id = $1", [FEED_STORY_ACCOUNTS.kai]);
    assert.equal(await callsign(), null);
  }));

test("a sale realizes its share of the basis, and a wallet with no Blast activity reads zero", { skip }, () =>
  withRoute(async (read) => {
    // 500 AGED left at $0.50 = $250 against $150 of basis; $250 from the sale against $150.
    assert.deepEqual((await page(await read(TRADER))).pnl?.totals, { total_usd: "200.00", unrealized_usd: "100.00", realized_usd: "100.00" });
    const quiet = (await page(await read(QUIET))).pnl;
    assert.deepEqual(quiet?.totals, { total_usd: "0.00", unrealized_usd: "0.00", realized_usd: "0.00" });
    assert.deepEqual(quiet?.assets, []);
  }));

test("public fills show both directions for exactly one address, without a profile or known profit", { skip }, () =>
  withRoute(async (_, admin, trades) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,symbol,decimals) VALUES ($1,'USDC',6) ON CONFLICT (coin_type) DO UPDATE SET symbol='USDC',decimals=6", [PORTFOLIO_COIN_TYPES.usdc]);
    // The 1,000 coins the buy's transaction sent on, stored as a sale without dollars, are no fill.
    await seedChainRead(admin, {
      activity: [{
        checkpoint: 80_002, tx_slot: 0, event_slot: 4_294_967_295, part: 0, timestamp_ms: NOW - 50_000, digest: "Wb2".padEnd(44, "1"),
        kind: "trade_sell", product: "market", actor: TRADER, tx_sender: TRADER, presale_id: FEED_STORY_PRESALES.migratedLongAgo,
        coin_type: AGED_COIN, quote_type: PORTFOLIO_COIN_TYPES.usdc, quote_amount: "300000000", coin_amount: "1000000000000", quote_refund: null,
        usd_value: null, usd_price_as_of_ms: null, venue: "other", participants_after: null, total_commitments_after: null,
      }],
    });
    const response = await trades(TRADER);
    assert.equal(response.status, 200);
    const page = walletTradesSchema.parse(await response.json());
    assert.equal(page.address, TRADER);
    assert.equal(page.trades[0]?.quote_symbol, "USDC");
    assert.equal(page.trades[0]?.quote_decimals, 6);
    assert.deepEqual(page.trades.map((fill) => [fill.kind, fill.timestamp_ms, fill.coin_atoms]), [
      ["trade_sell", String(NOW - 40_000), "500000000000"],
      ["trade_buy", String(NOW - 50_000), "1000000000000"],
    ]);
    assert.equal(page.next, null);
    assert.equal(page.summary, undefined);
    const one = walletTradesSchema.parse(await (await trades(TRADER, "?coin=" + encodeURIComponent(AGED_COIN))).json());
    assert.equal(one.next, null);
    assert.deepEqual(one.summary?.map(s => [s.kind, s.count, s.coin_atoms]), [
      ["trade_buy", 1, "1000000000000"], ["trade_sell", 1, "500000000000"],
    ]);
    assert.deepEqual(walletTradesSchema.parse(await (await trades(QUIET)).json()).trades, []);
    assert.equal((await trades("0x1")).status, 400);
    assert.equal((await trades(STRANGER, "?before=no")).status, 400);
    assert.equal((await trades(TRADER, "?wallet=someone")).status, 400);
  }));

test("exactly 50 trades need no continuation and their totals use the execution quote", { skip }, () =>
  withRoute(async (_, admin, trades) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,symbol,decimals) VALUES ($1,'USDC',6) ON CONFLICT (coin_type) DO UPDATE SET decimals=6", [PORTFOLIO_COIN_TYPES.usdc]);
    await seedChainRead(admin, {
      activity: Array.from({ length: WALLET_TRADE_LIMIT }, (_, part) => ({
        checkpoint: 85_001, tx_slot: 0, event_slot: 2, part, timestamp_ms: NOW - 1000, digest: "Wb4".padEnd(44, "1"),
        kind: "trade_buy", product: "market", actor: QUIET, tx_sender: STRANGER, presale_id: FEED_STORY_PRESALES.migratedLongAgo,
        coin_type: AGED_COIN, quote_type: PORTFOLIO_COIN_TYPES.usdc, quote_amount: "250000", coin_amount: "1000000", quote_refund: null,
        usd_value: null, usd_price_as_of_ms: null, venue: "cetus", participants_after: null, total_commitments_after: null,
      })),
    });
    const page = walletTradesSchema.parse(await (await trades(QUIET, "?coin=" + encodeURIComponent(AGED_COIN))).json());
    assert.equal(page.trades.length, 50);
    assert.equal(page.next, null);
    assert.equal(page.summary?.[0]?.count, 50);
    assert.equal(page.summary?.[0]?.usd_value, "12.5");
  }));

test("public fills page tied times, pin the initial cut and reject cross-wallet cursors", { skip }, () =>
  withRoute(async (_, admin, trades) => {
    const at = NOW - 1000;
    await seedChainRead(admin, {
      activity: Array.from({ length: WALLET_TRADE_LIMIT * 20 + 2 }, (_, part) => ({
        checkpoint: 85_001, tx_slot: 0, event_slot: 2, part, timestamp_ms: at, digest: "Wb4".padEnd(44, "1"),
        kind: "trade_buy", product: "market", actor: QUIET, tx_sender: STRANGER, presale_id: part >= WALLET_TRADE_LIMIT * 18 ? FEED_STORY_PRESALES.migratedRecently : FEED_STORY_PRESALES.migratedLongAgo,
        coin_type: part >= WALLET_TRADE_LIMIT * 18 ? FEED_STORY_PRESALES.migratedRecently + "::coin::MIGR" : AGED_COIN,
        quote_type: PORTFOLIO_COIN_TYPES.usdc, quote_amount: "1", coin_amount: "1", quote_refund: null,
        usd_value: null, usd_price_as_of_ms: null, venue: "cetus", participants_after: null, total_commitments_after: null,
      })),
    });
    const first = walletTradesSchema.parse(await (await trades(QUIET)).json());
    const scoped = "?coin=" + encodeURIComponent(AGED_COIN);
    const filtered = walletTradesSchema.parse(await (await trades(QUIET, scoped)).json());
    assert.ok(first.trades.every(row => row.coin_type !== AGED_COIN));
    assert.equal(filtered.trades.length, WALLET_TRADE_LIMIT);
    assert.ok(filtered.trades.every(row => row.coin_type === AGED_COIN));
    assert.ok(filtered.next);
    assert.equal(filtered.summary?.length, 1);
    assert.equal(filtered.summary?.[0]?.count, WALLET_TRADE_LIMIT * 18);
    assert.equal(filtered.summary?.[0]?.coin_atoms, String(WALLET_TRADE_LIMIT * 18));
    assert.equal(filtered.summary?.[0]?.quote_atoms, String(WALLET_TRADE_LIMIT * 18));
    const continuation = "&before=" + encodeURIComponent(filtered.next);
    const unrelated = "?coin=" + encodeURIComponent(PORTFOLIO_COIN_TYPES.usdc);
    assert.deepEqual(walletTradesSchema.parse(await (await trades(QUIET, unrelated)).json()).trades, []);
    const older = walletTradesSchema.parse(await (await trades(QUIET, scoped + continuation)).json());
    assert.equal(older.trades.length, WALLET_TRADE_LIMIT);
    assert.equal(older.summary, undefined);
    assert.ok(older.trades.every(row => row.coin_type === AGED_COIN));
    assert.equal(new Set([...filtered.trades, ...older.trades].map(row => row.id)).size, WALLET_TRADE_LIMIT * 2);
    assert.equal((await trades(QUIET, unrelated + continuation)).status, 400);
    assert.equal((await trades(QUIET, scoped + "&coin=bad")).status, 400);
    assert.equal(first.trades.length, WALLET_TRADE_LIMIT);
    assert.equal(first.trades[0]?.usd_value, null);
    assert.equal(first.trades[0]?.settlement, "gross");
    assert.ok(first.next);
    const search = "?before=" + encodeURIComponent(first.next);
    const pinned = walletTradesSchema.parse(await (await trades(QUIET, "?through=90000")).json());
    assert.ok(pinned.next);
    const cursorPage = "&before=" + encodeURIComponent(pinned.next);
    const pinnedNext = walletTradesSchema.parse(await (await trades(QUIET, "?through=90000" + cursorPage)).json());
    assert.equal(pinnedNext.market_through, "90000");
    assert.equal(pinnedNext.receipts_through, "90000");
    assert.equal((await trades(QUIET, "?through=90001" + cursorPage)).status, 400);
    await admin.query("UPDATE public.watermarks SET checkpoint_hi_inclusive = checkpoint_hi_inclusive + 10 WHERE pipeline = 'market'");
    let cursor = first.next;
    const ids = first.trades.map((fill) => fill.id);
    for (let i = 1; i < 20; i++) {
      const current = walletTradesSchema.parse(await (await trades(QUIET, "?before=" + encodeURIComponent(cursor))).json());
      assert.equal(current.market_through, first.market_through);
      assert.equal(current.trades.length, WALLET_TRADE_LIMIT);
      ids.push(...current.trades.map((fill) => fill.id));
      assert.ok(current.next);
      cursor = current.next;
    }
    const second = walletTradesSchema.parse(await (await trades(QUIET, "?before=" + encodeURIComponent(cursor))).json());
    assert.equal(second.market_through, first.market_through);
    assert.deepEqual([...filtered.trades, ...older.trades].map(row => row.id), ids.slice(WALLET_TRADE_LIMIT * 2 + 2, WALLET_TRADE_LIMIT * 4 + 2));
    assert.equal(second.trades.length, 2);
    assert.equal(second.next, null);
    assert.equal(new Set([...ids, ...second.trades.map((t) => t.id)]).size, WALLET_TRADE_LIMIT * 20 + 2);
    assert.equal((await trades(TRADER, search)).status, 400);
    assert.equal((await trades(QUIET, search + "&before=123")).status, 400);
  }));

test("test-quote curves stay hidden even when the later fill is on a public venue", { skip }, () =>
  withRoute(async (_, admin, trades) => {
    const coin = (i: number) => `${hex(String(7100 + i))}::coin::COIN`;
    for (const i of [0, 1]) {
      await admin.query(`INSERT INTO public.pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
        VALUES ($1,'blast_curve',$2,$3,'graduated',75000,$4)`, [`blast_curve:${hex(String(8100 + i))}`, coin(i),
        i === 0 ? PORTFOLIO_COIN_TYPES.sui : CREATE_TEST_SUI_QUOTE_TYPE, NOW - 20000]);
    }
    await seedChainRead(admin, {
      activity: [0, 1].map((part) => ({
        checkpoint: 85_001, tx_slot: 0, event_slot: 2, part, timestamp_ms: NOW - 500, digest: "Wb5".padEnd(44, "1"),
        kind: "trade_buy", product: "market", actor: QUIET, tx_sender: STRANGER, presale_id: null,
        coin_type: coin(part), quote_type: PORTFOLIO_COIN_TYPES.sui, quote_amount: "1", coin_amount: "1", quote_refund: null,
        usd_value: null, usd_price_as_of_ms: null, venue: "cetus", participants_after: null, total_commitments_after: null,
      })),
    });
    const page = walletTradesSchema.parse(await (await trades(QUIET)).json());
    assert.deepEqual(page.trades.map((fill) => fill.coin_type), [coin(0)]);
  }));

test("one wallet interval ties the chart, assets and paged fills to the receipt boundary", { skip }, () =>
  withRoute(async (read, admin, trades) => {
    await admin.query(`INSERT INTO blast_infra_fixture.price_history VALUES ($1,'5m',$2,0.5,$3,'pool')`,
      [AGED_COIN, Math.floor((NOW - 10000) / 300000) * 300000, NOW - 10000]);
    const all = await page(await read(TRADER + "?research=page"));
    assert.equal(all.pnl.totals.total_usd, "200.00");
    for (const [period, days] of [["1w", 7], ["1m", 30]] as const) {
      const result = await read(TRADER + "?research=" + period);
      assert.equal(result.status, 200);
      const record = walletIntervalSchema.parse(await result.json());
      assert.equal(record.address, TRADER);
      assert.equal(record.start_ms, NOW - 2000 - days * 86_400_000);
      assert.equal(record.pnl.totals.realized_usd, "100.00");
      assert.equal(record.pnl.totals.unrealized_usd, "100.00");
      assert.equal(record.pnl.totals.total_usd, "200.00");
      assert.equal(record.pnl.totals.total_usd, record.pnl.assets[0]?.total_usd);
      assert.equal(record.daily_usd.length, days + 1);
      assert.equal(record.daily_usd.at(-1), record.pnl.totals.total_usd);
      assert.equal(record.pnl.wallet_sync.checkpoint, String(RECEIPTS));
    }
    const response = await read(TRADER + "?research=snapshot");
    const recent = await read(TRADER + "?research=recent");
    assert.equal(recent.headers.get("Cache-Control"), "no-store");
    const first = await recent.json();
    assert.equal(first.routes, null);
    assert.deepEqual(first.direct, (await response.clone().json()).direct);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const snapshot = await response.json();
    assert.deepEqual(Object.keys(snapshot).sort(), ["direct", "month", "read_at_ms", "routes"]);
    assert.equal(snapshot.routes, null, "an older replica cannot certify routed coverage");
    const cut = walletIntervalSchema.parse(snapshot.month).pnl.wallet_sync.checkpoint;
    assert.equal(cut, String(RECEIPTS));
    assert.deepEqual(snapshot.direct, await (await trades(TRADER, "?through=" + cut)).json());
    assert.deepEqual(await (await read(TRADER + "?research=snapshot")).json(), snapshot);
    assert.equal((await read(TRADER + "?research=snapshot&through=99")).status, 400);
    const before = walletTradesSchema.parse(await (await trades(TRADER, "?through=80002")).json());
    assert.deepEqual(before.trades.map(t => t.kind), ["trade_buy"]);
    assert.equal((await trades(TRADER, "?through=100001")).status, 400);
    const quiet = walletIntervalSchema.parse(await (await read(QUIET + "?research=1w")).json());
    assert.equal(quiet.pnl.totals.total_usd, null);
    assert.deepEqual(quiet.daily_usd, []);
    assert.equal((await read(QUIET + "?research=all")).status, 400);
    assert.equal((await read(QUIET + "?research=1w&research=1m")).status, 400);
    const launches = walletLaunchesSchema.parse(await (await read(QUIET + "?research=launches")).json());
    assert.deepEqual(launches, { address: QUIET, launches: [], more: false });
  }));

test("the first page pins unchanged balances, PnL and both trade sources to a recent common checkpoint", { skip }, () =>
  withRoute(async (read, admin) => {
    const common = RECEIPTS - 4;
    await admin.query(`
      CREATE VIEW chain_read_v1.wallet_route_live AS
        SELECT decode(substr(owner, 3), 'hex') AS owner, 90000::bigint AS finished, 0::bigint AS floor_cp,
          ${common}::bigint AS through_cp, NULL::bigint AS checkpoint, NULL::bigint AS ordinal, NULL::jsonb AS proof
        FROM blast_infra_fixture.coin_balances;
      CREATE VIEW chain_read_v1.wallet_route_history AS SELECT * FROM chain_read_v1.wallet_route_live WHERE false;
      GRANT SELECT ON chain_read_v1.wallet_route_live, chain_read_v1.wallet_route_history TO blast_replica`);
    await admin.query("INSERT INTO blast_infra_fixture.checkpoint_headers (checkpoint, timestamp_ms) VALUES ($1,$2)", [common, NOW - 7_000]);
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET updated_checkpoint = $1 WHERE owner = $2", [common + 1, STRANGER]);
    await admin.query("INSERT INTO blast_infra_fixture.price_history VALUES ($1,'5m',$2,0.5,$3,'pool')",
      [AGED_COIN, Math.floor((NOW - 10000) / 300000) * 300000, NOW - 10000]);
    const first = await (await read(TRADER + "?research=recent")).json();
    const month = walletIntervalSchema.parse(first.month);
    assert.equal(month.pnl.wallet_sync.checkpoint, String(common));
    assert.equal(month.pnl.wallet_sync.as_of_ms, NOW - 7_000);
    assert.equal(month.daily_usd.at(-1), "200.00");
    assert.equal(month.pnl.totals.total_usd, month.daily_usd.at(-1));
    assert.equal(first.direct.market_through, String(common));
    assert.equal(first.direct.receipts_through, String(common));
    assert.deepEqual(first.direct.trades.map((t: { kind: string }) => t.kind), ["trade_sell", "trade_buy"]);
    assert.equal(first.routes.through, common);
    assert.equal(first.routes.trades.length, 0);
    const changed = await (await read(STRANGER + "?research=recent")).json();
    assert.equal(changed.month.pnl.wallet_sync.checkpoint, String(RECEIPTS));
    assert.equal(changed.routes, null);
    assert.equal((await (await read(TRADER + "?research=snapshot")).json()).month.pnl.wallet_sync.checkpoint, String(RECEIPTS));
    const db = autocommitReader(admin, "social", { prepare: true });
    for (const lag of [10000, 10001, -1]) {
      await admin.query("UPDATE blast_infra_fixture.checkpoint_headers SET timestamp_ms = $1 WHERE checkpoint = $2", [NOW - 2000 - lag, common]);
      assert.equal((await readRecentHoldings(db, TRADER)).sync.checkpoint, String(lag === 10000 ? common : RECEIPTS));
    }
    await admin.query("DELETE FROM blast_infra_fixture.checkpoint_headers WHERE checkpoint = $1", [common]);
    assert.equal((await readRecentHoldings(db, TRADER)).sync.checkpoint, String(RECEIPTS));
  }));
