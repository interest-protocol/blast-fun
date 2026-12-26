import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { seedChainRead, type ChainPresalePositionRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { seedTradeReceipts, urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { FEED_STORY_ACCOUNTS, FEED_STORY_PRESALES, FEED_STORY_WALLETS, seedFeedStory } from "../../../../../core/test/fixtures/modules/social/feed/feed-story.ts";
import { createSocialRouteKit, SOCIAL_PUBLIC_FRESH_CACHE_CONTROL } from "@blast/server/modules/social/route-kit/route.ts";
import { createSocialPublicPortfolioRoute } from "@blast/server/modules/social/portfolio/public-route.ts";
import { readAccountAddresses } from "@blast/server/modules/social/accounts/read-wallet-addresses.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { createSocialPortfolioRoute } from "@blast/server/modules/social/portfolio/route.ts";
import { hex } from "../../../../../core/test/kit.ts";

/**
 * Social-feed UI-07 (owner decision OA-10): `GET
 * /api/social/profiles/{callsign}/portfolio`, the public read of a
 * portfolio (every live account's is public, 0211), over the feed story. The
 * public route reads as the replica role (`blast_replica`); the owner's
 * `/me/portfolio` as the web role (`blast_web`). Wallet balances are indexed fixture rows.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-public-portfolio-app";
const PEPPER = "social-public-portfolio-pepper-0123456789abcdef";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const validator = createSocialValidator();
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 6, statementTimeoutMs: 5_000 };
const NOW = Date.now();
const SUI = PORTFOLIO_COIN_TYPES.sui;
const USDC = PORTFOLIO_COIN_TYPES.usdc;
const W = FEED_STORY_WALLETS;
const P = FEED_STORY_PRESALES;
/** Kai's second proven wallet and his presale embedded wallet. */
const KAI_SECOND = hex("ca2");
const KAI_EMBEDDED = hex("ce1");
/** An address Kai and a Mission Control member both claim: it belongs to neither. */
const CONTESTED = hex("c0c0");
const AGED_COIN = `${P.migratedLongAgo}::coin::AGED`;

function bearer(did: string): string {
  const now = Math.floor(Date.now() / 1_000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: now + 3_600, iat: now - 60, iss: "privy.io", sid: "s-1", sub: did });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `Bearer ${header}.${payload}.${signature.toString("base64url")}`;
}
const KAI = bearer("did:privy:feed-story-kai");
const NOVA = bearer("did:privy:feed-story-nova");

const BALANCES: Readonly<Record<string, string>> = {
  [`${W.kai}|${SUI}`]: "1500000000",
  [`${KAI_SECOND}|${SUI}`]: "2000000000",
  [`${KAI_EMBEDDED}|${USDC}`]: "10000000",
  [`${W.nova}|${SUI}`]: "1000000000",
  [`${CONTESTED}|${SUI}`]: "999000000000",
};

function position(presaleId: string, wallet: string, commitment: string, minutesAgo: number): ChainPresalePositionRow {
  return {
    presale_id: presaleId, wallet, commitment, last_commit_ms: NOW - minutesAgo * 60_000,
    claim_digest: null, claimed_tokens: null, claimed_quote_refund: null, claimed_ms: null,
  };
}

type Fixture = Readonly<{
  admin: Pool;
  replica: Pool;
  /** The public read, with optional headers (a token is never read). */
  read(callsign: string, headers?: Record<string, string>, query?: string): Promise<Response>;
  /** The owner's own portfolio. */
  own(token: string, query?: string): Promise<Response>;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const { url } = database;
  const admin = createPool(url, { max: 4 });
  await seedFeedStory(admin, { nowMs: NOW });
  const since = new Date(NOW - 30 * 86_400_000).toISOString();
  await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, $3), ($4, $2, $3)", [
    KAI_SECOND, FEED_STORY_ACCOUNTS.kai, since, CONTESTED,
  ]);
  // Kai's presale embedded wallet (by his own Privy DID); a member (below) also holds the contested address.
  await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address, resolved_at) VALUES ($1, $2, $3)", [
    "did:privy:feed-story-kai", KAI_EMBEDDED, since,
  ]);
  await admin.query(
    `INSERT INTO mission_control_profiles (profile_id, privy_did, x_subject, sui_address, provider_wallet_reference, callsign, disclosure_version, disclosure_accepted_at)
     VALUES ('00000000-0000-4000-8000-00000000c0c0', 'did:privy:contested', 'x-contested', $1, 'ref-contested', 'contested', 'fixture-v1', now())`,
    [hex("9c0c0")],
  );
  await admin.query(
    `INSERT INTO social_accounts (account_id, profile_id, onboarded_at) VALUES ('00000000-0000-4000-8000-00000000c0c1', '00000000-0000-4000-8000-00000000c0c0', now())`,
  );
  await admin.query(
    `INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
     VALUES ('00000000-0000-4000-8000-00000000c0c2', '00000000-0000-4000-8000-00000000c0c0', 'slush', $1, 'ref-c0c0', true, $2)`,
    [CONTESTED, since],
  );
  await seedChainRead(admin, {
    // R3-32: Kai bought 1,000 AGED for $300 from his second wallet and holds them; they trade at $0.50.
    activity: [{
      checkpoint: 80_001, tx_slot: 0, event_slot: 1, part: 0, timestamp_ms: NOW - 60_000, digest: "Pb1".padEnd(44, "1"),
      kind: "trade_buy", product: "market", actor: KAI_SECOND, tx_sender: KAI_SECOND, presale_id: P.migratedLongAgo,
      coin_type: AGED_COIN, quote_type: USDC, quote_amount: "300000000", coin_amount: "1000000000000", quote_refund: null,
      usd_value: "300", usd_price_as_of_ms: NOW - 60_000, venue: "cetus", participants_after: null, total_commitments_after: null,
    }],
    coin_balances: [{ coin_type: AGED_COIN, owner: KAI_SECOND, balance: "1000000000000", updated_checkpoint: 80_001 }],
    presale_positions: [
      position(P.open, W.kai, "20000000", 10),
      position(P.open, KAI_EMBEDDED, "30000000", 5),
      position(P.funded, KAI_SECOND, "11000000", 3 * 24 * 60),
      position(P.open, W.nova, "20000000", 8),
      position(P.migratedRecently, CONTESTED, "5000000000", 30),
    ],
    prices: [
      { coin_type: SUI, usd_price: "3.5", as_of_ms: NOW - 10_000, source: "pyth" },
      { coin_type: USDC, usd_price: "1", as_of_ms: NOW - 10_000, source: "pyth" },
      { coin_type: AGED_COIN, usd_price: "0.5", as_of_ms: NOW - 10_000, source: "pool" },
    ],
  });
  const web = createRuntimePool(urlAs(url, "blast_web"), POOL, "social-public-portfolio-web");
  const replica = createRuntimePool(urlAs(url, "blast_replica"), POOL, "social-public-portfolio-replica");
  try {
    assert.equal((await replica.query("SELECT current_user AS role")).rows[0]?.role, "blast_replica");
    const accounts = new PostgresSocialAccounts(() => web);
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: createPrivyTokenVerifier({
        appId: APP_ID,
        verificationKey: keys.publicKey.export({ format: "pem", type: "spki" }).toString(),
      }),
      limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: PEPPER }),
      accounts,
      primary: () => web,
    });
    for (const [key, balance] of Object.entries(BALANCES)) {
      const [owner, coin] = key.split("|");
      await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,$3,80001) ON CONFLICT (coin_type,owner) DO UPDATE SET balance=excluded.balance", [coin, owner, balance]);
      await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner,timestamp_ms) VALUES ($1,$2) ON CONFLICT DO NOTHING", [owner,NOW]);
    }
    await seedTradeReceipts(admin);
    const replicaDb = autocommitReader(replica, "social", { prepare: true });
    const publicRoute = createSocialPublicPortfolioRoute({ kit, database: () => replicaDb, now: () => NOW });
    const webDb = autocommitReader(web, "social", { prepare: true });
    const ownRoute = createSocialPortfolioRoute({ kit, wallets: accounts, activeWallet: async () => KAI_EMBEDDED, database: () => webDb, now: () => NOW });
    await run({
      admin,
      replica,
      read: (callsign, headers = {}, query = "") =>
        publicRoute.GET(new Request(`${ORIGIN}/api/social/profiles/${callsign}/portfolio${query}`, { headers: { "x-forwarded-for": "203.0.113.5", ...headers } }), testClient("203.0.113.5")),
      own: (token, query = "") => ownRoute.GET(new Request(`${ORIGIN}/api/social/me/portfolio${query}`, { headers: { authorization: token } }), testClient()),
    });
  } finally {
    await Promise.all([admin.end(), web.end(), replica.end()]);
    await database.drop();
  }
}

async function refused(response: Response, status: number, code: string): Promise<void> {
  const body = (await response.json()) as { error: { code: string } };
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(body.error.code, code);
  assert.deepEqual(validator.validate("error", body).errors, []);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(response.headers.get("x-request-id"));
}

async function portfolio(response: Response, cacheControl: string): Promise<SocialPortfolio> {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(validator.validate("portfolio-response", body).errors, []);
  assert.equal(response.headers.get("cache-control"), cacheControl);
  return body as SocialPortfolio;
}

test("UI-07 (OA-10, 0211): every live account's portfolio is public; a private (closed) account's is refused", { skip }, () =>
  withFixture(async ({ read, own }) => {
    // Ghost's row is private, the state only a closed account has now: refused, and errors are never cached.
    await refused(await read("ghost"), 403, "portfolio_private");
    await refused(await read("nobody_here"), 404, "not_found");
    await refused(await read("Not%20A%20Callsign"), 400, "invalid_parameter");

    // Kai never opted in: anyone reads exactly what Kai's own read shows, shared at the edge 10 s (OA-30), naming no wallet.
    const shared = await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL);
    const mine = await portfolio(await own(KAI), "private, no-store");
    assert.deepEqual(shared, mine);
    const text = JSON.stringify(shared);
    for (const address of [W.kai, KAI_SECOND, KAI_EMBEDDED, CONTESTED]) assert.equal(text.includes(address.slice(2)), false);
    // 1.5 + 2 SUI at $3.50 and 10 USDC; positions in the open (both wallets) and funded sales; the contested address counts for nobody.
    assert.deepEqual(shared.balances, { sui: { atoms: "3500000000", usd: "12.25" }, usdc: { atoms: "10000000", usd: "10.00" } });
    assert.deepEqual(shared.positions?.map((row) => [row.presale_id, row.commitment, row.status]), [
      [P.open, "50000000", "open"],
      [P.funded, "11000000", "closed"],
    ]);

    // A token changes nothing: the read never looks at the caller.
    assert.deepEqual(await portfolio(await read("kai", { authorization: NOVA }), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL), shared);
  }));

test("R3-32-AC-7 (amended by OA-30): a public portfolio carries the cost basis, a private one carries none; only the public one is shared, 10 s", { skip }, () =>
  withFixture(async ({ read, own }) => {
    // Private (a closed account): a refusal with no portfolio field at all, never cached.
    const closed = await read("ghost");
    const refusal = await closed.clone().json() as Record<string, unknown>;
    await refused(closed, 403, "portfolio_private");
    assert.deepEqual(Object.keys(refusal), ["error"]);
    for (const field of ["basis_usd", "basis_complete", "pnl_usd", "pnl_multiple", "coins", "positions"]) {
      assert.equal(JSON.stringify(refusal).includes(field), false, field);
    }

    // The owner's read: 1,000 AGED for $300, worth $500. Every position carries its coin's figures too.
    const mine = await portfolio(await own(KAI), "private, no-store");
    const figures = { basis_usd: "300.00", basis_complete: true, pnl_usd: "200.00", pnl_multiple: "1.6667" };
    assert.deepEqual(mine.coins, [{ coin_type: AGED_COIN, symbol: "AGED", name: "Aged", decimals: 9, icon_url: "https://i.blast.test/aged.png", presale_id: P.migratedLongAgo, balance: "1000000000000", value_usd: "500.00", value_usd_exact: "500", ...figures }]);
    assert.ok(mine.positions!.every((row) => "basis_usd" in row && "basis_complete" in row && "pnl_usd" in row && "pnl_multiple" in row));

    // Public (every live account): the same fields and figures, shared at the edge 10 s and never stale (OA-30).
    const shared = await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL);
    assert.deepEqual(shared.coins, mine.coins);
    assert.deepEqual(shared.positions, mine.positions);

    // Asked for, the cost before rounding comes too, on both reads; without the parameter the shape above is unchanged.
    const exact = [{ ...mine.coins![0], basis_usd_exact: "300" }];
    assert.deepEqual((await portfolio(await own(KAI, "?basis_exact=1"), "private, no-store")).coins, exact);
    assert.deepEqual((await portfolio(await read("kai", {}, "?basis_exact=1"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL)).coins, exact);
  }));

test("an unavailable mark preserves the acquisition basis without valuing the coin or reporting gains", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    await seedChainRead(admin, { presale_positions: [position(P.migratedLongAgo, KAI_SECOND, "300000000", 10)] });
    await admin.query("INSERT INTO blast_infra_fixture.coin_unavailable (coin_type) VALUES ($1)", [AGED_COIN]);
    const mine = await portfolio(await own(KAI), "private, no-store");
    const aged = mine.coins?.find((coin) => coin.coin_type === AGED_COIN);
    assert.ok(aged);
    assert.deepEqual([aged.value_usd, aged.value_usd_exact], [null, null]);
    assert.deepEqual([aged.basis_usd, aged.basis_complete], ["300.00", true]);
    const summary = await portfolio(await own(KAI, "?view=summary"), "private, no-store");
    for (const response of [mine, summary]) {
      const row = response.positions?.find((item) => item.presale_id === P.migratedLongAgo);
      assert.ok(row);
      assert.deepEqual([row.basis_usd, row.basis_complete, row.pnl_usd, row.pnl_multiple], ["300.00", true, null, null]);
    }
    assert.deepEqual([aged.pnl_usd, aged.pnl_multiple], [null, null]);
  }));

test("the full portfolio does not price gain when a same-transaction buy and sell lack chain order", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    const row = {
      checkpoint: 80_002, tx_slot: 0, part: 0, timestamp_ms: NOW - 30_000, digest: "Pb2".padEnd(44, "1"),
      product: "market", actor: KAI_SECOND, tx_sender: KAI_SECOND, presale_id: P.migratedLongAgo,
      coin_type: AGED_COIN, quote_type: USDC, quote_amount: "100000000", coin_amount: "200000000000", quote_refund: null,
      usd_value: "100", usd_price_as_of_ms: NOW - 30_000, venue: "cetus", participants_after: null, total_commitments_after: null,
    } as const;
    await seedChainRead(admin, {
      activity: [
        { ...row, event_slot: 1, kind: "trade_buy" },
        { ...row, event_slot: 4294967295, kind: "trade_sell" },
      ],
    });
    const mine = await portfolio(await own(KAI), "private, no-store");
    const aged = mine.coins?.find((coin) => coin.coin_type === AGED_COIN);
    assert.ok(aged);
    assert.equal(aged.basis_unavailable_reason, undefined);
    assert.equal(aged.balance, "1000000000000", "the two trades leave the same number of coins");
    assert.equal(aged.value_usd, "500.00", "the known market value is still useful");
    assert.deepEqual([aged.basis_usd, aged.basis_complete, aged.pnl_usd, aged.pnl_multiple], [null, false, null, null]);
  }));

test("a signed trade costs its swap's price: the pool's dollars when it has none, and no sale the pool does not show", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    const at = NOW - 30_000;
    const row = {
      checkpoint: 80_002, tx_slot: 0, part: 0, timestamp_ms: at, digest: "Pb2".padEnd(44, "1"),
      product: "market", actor: KAI_SECOND, tx_sender: KAI_SECOND, presale_id: P.migratedLongAgo,
      coin_type: AGED_COIN, quote_type: SUI, quote_amount: "20000000000", coin_amount: "200000000000", quote_refund: null,
      usd_value: null, usd_price_as_of_ms: null, venue: "other", participants_after: null, total_commitments_after: null,
    } as const;
    await seedChainRead(admin, {
      activity: [
        // Paid in a third coin: the indexer stores no dollars, the coin's one pool swap says $60.
        { ...row, event_slot: 4294967295, kind: "trade_buy" },
        // A $40 swap of 100 coins that delivered 99.7: the leftover row repeats the swap's SUI.
        { ...row, checkpoint: 80_003, event_slot: 1, kind: "trade_buy", coin_amount: "100000000000", usd_value: "40", usd_price_as_of_ms: at },
        { ...row, checkpoint: 80_003, event_slot: 4294967295, kind: "trade_sell", coin_amount: "300000000" },
        // Beside another market's trade the balance row takes its pool swap's slot: the swap says $30, not $90.
        { ...row, checkpoint: 80_004, event_slot: 1, part: 1, kind: "trade_buy", coin_amount: "100000000000", usd_value: "90", usd_price_as_of_ms: at },
        // Two buys in one transaction: the balance row costs the one swap the event does not stand for, $30.
        { ...row, checkpoint: 80_006, event_slot: 1, kind: "trade_buy", coin_amount: "100000000000", usd_value: "40", usd_price_as_of_ms: at },
        { ...row, checkpoint: 80_006, event_slot: 4294967295, kind: "trade_buy", coin_amount: "100000000000", usd_value: "90", usd_price_as_of_ms: at },
      ],
    });
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
      (80002, 0, 3, $2, 'bluefin', 'pool', $1, $3, 20000000000, 60), (80003, 0, 1, $2, 'cetus', 'pool', $1, $3, 20000000000, 40),
      (80004, 0, 1, $2, 'cetus', 'pool', $1, $3, 20000000000, 30),
      (80006, 0, 1, $2, 'cetus', 'pool', $1, $3, 20000000000, 40), (80006, 0, 2, $2, 'bluefin', 'pool', $1, $3, 20000000000, 30)`, [AGED_COIN, at, SUI]);
    await admin.query(`INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES
      ($1, $2, 80002, 0, $3, $4, NULL, 200000000000, 0, true), ($1, $2, 80003, 0, $3, $4, NULL, 99700000000, 0, true),
      ($1, $2, 80004, 0, $3, $4, NULL, 100000000000, 0, true), ($1, $2, 80006, 0, $3, $4, NULL, 200000000000, 0, true)`, [KAI_SECOND, AGED_COIN, at, row.digest]);
    const aged = async (balance: string) => {
      await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance = $3 WHERE coin_type = $1 AND owner = $2", [AGED_COIN, KAI_SECOND, balance]);
      const coin = (await portfolio(await own(KAI), "private, no-store")).coins?.find((held) => held.coin_type === AGED_COIN);
      return [coin?.basis_usd, coin?.basis_complete, coin?.value_usd, coin?.pnl_usd];
    };
    assert.deepEqual(await aged("1599700000000"), ["500.00", true, "799.85", "299.85"]);
    // Someone else received coins of the $60 swap too: what those 200 cost is not known, the rest stands.
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES ($1, $2, 80002, 0, $3, $4, NULL, 100000000000, 0, true)", [hex("9f1f7"), AGED_COIN, at, row.digest]);
    assert.deepEqual(await aged("1599700000000"), ["440.00", false, "799.85", null]);
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_movements WHERE owner = $1", [hex("9f1f7")]);
    // Buying 100 for $10 and sending 50 away with some USDC: the buy's own swap is no proof of a sale.
    await seedChainRead(admin, {
      activity: [
        { ...row, checkpoint: 80_005, event_slot: 1, kind: "trade_buy", coin_amount: "100000000000", usd_value: "10", usd_price_as_of_ms: at },
        { ...row, checkpoint: 80_005, event_slot: 4294967295, kind: "trade_sell", quote_type: USDC, quote_amount: "5000000", coin_amount: "50000000000", usd_value: "5", usd_price_as_of_ms: at },
      ],
    });
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume VALUES (80005, 0, 1, $2, 'cetus', 'pool', $1, $3, 20000000000, 10)", [AGED_COIN, at, SUI]);
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES ($1, $2, 80005, 0, $3, $4, NULL, 100000000000, 50000000000, true)", [KAI_SECOND, AGED_COIN, at, row.digest]);
    assert.deepEqual(await aged("1649700000000"), [null, false, "824.85", null]);
  }));

test("summary and full positions include untagged trades of the same sale coin", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    await seedChainRead(admin, {
      presale_positions: [position(P.migratedLongAgo, KAI_SECOND, "300000000", 10)],
      activity: [{
        checkpoint: 80_002, tx_slot: 0, event_slot: 1, part: 0, timestamp_ms: NOW - 30_000, digest: "Pb2".padEnd(44, "1"),
        kind: "trade_buy", product: "market", actor: KAI_SECOND, tx_sender: KAI_SECOND, presale_id: null,
        coin_type: AGED_COIN, quote_type: USDC, quote_amount: "100000000", coin_amount: "200000000000", quote_refund: null,
        usd_value: "100", usd_price_as_of_ms: NOW - 30_000, venue: "cetus", participants_after: null, total_commitments_after: null,
      }],
    });
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance = $1 WHERE coin_type = $2 AND owner = $3", ["1200000000000", AGED_COIN, KAI_SECOND]);
    await seedTradeReceipts(admin);
    for (const query of ["?basis_reason=1", "?view=summary&basis_reason=1"]) {
      const mine = await portfolio(await own(KAI, query), "private, no-store");
      const sale = mine.positions?.find((row) => row.presale_id === P.migratedLongAgo);
      assert.ok(sale);
      assert.deepEqual([sale.basis_usd, sale.basis_complete, sale.pnl_usd], ["400.00", true, "200.00"]);
    }
  }));

test("a bonding-curve coin has a gain; a trade of a coin Blast never launched sets no basis", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    const curve = `${hex("c0e")}::launched::CURVE`;
    const other = `${hex("0e1")}::other::MEME`;
    const launchId = hex("1a0");
    await admin.query("INSERT INTO coins (coin_type, decimals, launcher, pool_key, created_checkpoint, created_at_ms) VALUES ($1, 9, $2, $3, 900, $4), ($5, 9, $2, NULL, 900, $4)",
      [curve, KAI_SECOND, `blast_curve:${launchId}`, NOW - 120_000, other]);
    await admin.query("INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms) VALUES ($1, 'blast_curve', $2, $3, 'bonding', 900, $4)",
      [`blast_curve:${launchId}`, curve, SUI, NOW - 120_000]);
    const buy = (checkpoint: number, coin_type: string, coin_amount: string, usd_value: string) => ({
      checkpoint, tx_slot: 0, event_slot: 1, part: 0, timestamp_ms: NOW - 30_000, digest: `Pc${checkpoint}`.padEnd(44, "1"),
      kind: "trade_buy", product: "market", actor: KAI_SECOND, tx_sender: KAI_SECOND, presale_id: null,
      coin_type, quote_type: SUI, quote_amount: "1000000000", coin_amount, quote_refund: null,
      usd_value, usd_price_as_of_ms: NOW - 30_000, venue: "blast_curve", participants_after: null, total_commitments_after: null,
    } as const);
    await seedChainRead(admin, {
      // 2,000 CURVE in two buys for $600 ($0.30 each), now $0.50: worth $1,000, +$400, 1.6667×.
      activity: [buy(80_003, curve, "1000000000000", "200"), buy(80_004, curve, "1000000000000", "400"), buy(80_005, other, "1000000000000", "50")],
      coin_metadata: [curve, other].map((coin_type) => ({ coin_type, name: null, symbol: coin_type.split("::")[2], description: null, icon_url: null, decimals: 9 })),
      coin_balances: [
        { coin_type: curve, owner: KAI_SECOND, balance: "2000000000000", updated_checkpoint: 80_004 },
        { coin_type: other, owner: KAI_SECOND, balance: "1000000000000", updated_checkpoint: 80_005 },
      ],
      prices: [curve, other].map((coin_type) => ({ coin_type, usd_price: "0.5", as_of_ms: NOW - 10_000, source: "pool" as const })),
    });
    await seedTradeReceipts(admin);
    const mine = await portfolio(await own(KAI), "private, no-store");
    const coin = (type: string) => {
      const row = mine.coins?.find((held) => held.coin_type === type);
      assert.ok(row, `${type} is listed`);
      assert.equal(row.presale_id, null);
      return [row.value_usd, row.basis_usd, row.basis_complete, row.pnl_usd, row.pnl_multiple];
    };
    assert.deepEqual(coin(curve), ["1000.00", "600.00", true, "400.00", "1.6667"]);
    // The ledger reads Blast launches only, so an outside coin's trade cannot set its basis or crowd the scan.
    assert.deepEqual(coin(other), ["500.00", null, false, null, null]);
  }));

test("coins bought in one transaction, and sold in one, each keep their own cost", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    const at = NOW - 30_000;
    // $60 of one and $140 of the other for one payment, then half of each sold for $100 and $50.
    const coins = [{ coin: `${hex("c0a")}::kite::KITE`, bought: 60, sold: 100 }, { coin: `${hex("c0b")}::nova::NOVA`, bought: 140, sold: 50 }];
    const rows = coins.flatMap(({ coin, bought, sold }, part) => [
      { coin, part, checkpoint: 80_003, kind: "trade_buy", atoms: "1000000000000", usd: bought } as const,
      { coin, part, checkpoint: 80_004, kind: "trade_sell", atoms: "500000000000", usd: sold } as const,
    ]);
    const types = coins.map(({ coin }) => coin);
    await admin.query(`INSERT INTO coins (coin_type, decimals, launcher, pool_key, created_checkpoint, created_at_ms)
      SELECT coin, 9, $2, 'blast_curve:' || coin, 900, $3 FROM unnest($1::text[]) coin`, [types, KAI_SECOND, NOW - 120_000]);
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      SELECT 'blast_curve:' || coin, 'blast_curve', coin, $2, 'bonding', 900, $3 FROM unnest($1::text[]) coin`, [types, SUI, NOW - 120_000]);
    await seedChainRead(admin, {
      // As the indexer writes them: no event of their own, one part for each coin.
      activity: rows.map(({ coin, part, checkpoint, kind, atoms, usd }) => ({
        checkpoint, tx_slot: 0, event_slot: 4294967295, part, timestamp_ms: at, digest: `Pd${checkpoint}`.padEnd(44, "1"),
        kind, product: "market", actor: KAI_SECOND, tx_sender: KAI_SECOND, presale_id: null,
        coin_type: coin, quote_type: SUI, quote_amount: `${usd}000000000`, coin_amount: atoms, quote_refund: null,
        usd_value: String(usd), usd_price_as_of_ms: at, venue: "other", participants_after: null, total_commitments_after: null,
      })),
      coin_metadata: types.map((coin_type) => ({ coin_type, name: null, symbol: coin_type.split("::")[2], description: null, icon_url: null, decimals: 9 })),
      coin_balances: types.map((coin_type) => ({ coin_type, owner: KAI_SECOND, balance: "500000000000", updated_checkpoint: 80_004 })),
      prices: types.map((coin_type) => ({ coin_type, usd_price: "0.5", as_of_ms: NOW - 10_000, source: "pool" as const })),
    });
    await seedTradeReceipts(admin);
    // The wallet's receipts show one payment for both coins, so they prove none: each coin's pool swap has to.
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_settlements WHERE checkpoint IN (80003, 80004)");
    for (const { coin, part, checkpoint, usd } of rows) {
      await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume VALUES ($1, 0, $2, $3, 'cetus', 'pool', $4, $5, $6, $7)",
        [checkpoint, part + 1, at, coin, SUI, `${usd}000000000`, usd]);
    }
    const mine = await portfolio(await own(KAI), "private, no-store");
    assert.deepEqual(types.map((type) => {
      const held = mine.coins?.find((coin) => coin.coin_type === type);
      return [held?.value_usd, held?.basis_usd, held?.basis_complete];
    }), [["250.00", "30.00", true], ["250.00", "70.00", true]]);
  }));

test("a cost proven by slightly earlier receipts keeps the wallet's own checkpoint; without that proof the cost is withheld", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    await seedTradeReceipts(admin, 80001);
    await admin.query("UPDATE public.watermarks SET checkpoint_hi_inclusive=80002 WHERE pipeline IN ('market','presale')");
    await admin.query("UPDATE blast_infra_fixture.wallet_sync SET checkpoint=80002");
    const result = async () => (await portfolio(await own(KAI), "private, no-store")).coins?.find(c => c.coin_type === AGED_COIN);
    assert.equal((await result())?.basis_usd, null);
    // Home reads the summary first, then the full wallet until that is as new as the summary.
    const summary = await portfolio(await own(KAI, "?view=summary"), "private, no-store");
    assert.equal(summary.wallet_sync?.checkpoint, "80002");
    await admin.query(`INSERT INTO blast_infra_fixture.pnl_receipt_wallets
      SELECT owner, 80001, timestamp_ms - 1000 FROM blast_infra_fixture.wallet_sync`);
    const aligned = await portfolio(await own(KAI), "private, no-store");
    assert.deepEqual(aligned.wallet_sync, summary.wallet_sync);
    assert.equal(aligned.coins?.find(c => c.coin_type === AGED_COIN)?.basis_usd, "300.00");
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_wallets SET timestamp_ms=$1", [Date.now() - 121000]);
    assert.equal((await result())?.basis_usd, null);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_wallets SET timestamp_ms=$1", [Date.now() - 1000]);
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_wallets WHERE owner=$1", [KAI_EMBEDDED]);
    assert.equal((await result())?.basis_usd, null);
  }));

test("a raw synthetic buy before the PnL period names its missing classification, unless the wallet signed it", { skip }, () =>
  withFixture(async ({ admin, own, read }) => {
    await admin.query(`
      UPDATE blast_infra_fixture.activity SET event_slot = 4294967295, tx_sender = '${hex("beef")}' WHERE checkpoint = 80001;
      UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint = 80002;
    `);
    const legacy = await portfolio(await own(KAI), "private, no-store");
    const legacyCoin = legacy.coins?.find((coin) => coin.coin_type === AGED_COIN);
    assert.ok(legacyCoin);
    assert.equal("basis_unavailable_reason" in legacyCoin, false);
    const shared = await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL);
    assert.deepEqual(shared.coins, legacy.coins);
    const mine = await portfolio(await own(KAI, "?basis_reason=1"), "private, no-store");
    const aged = mine.coins?.find((coin) => coin.coin_type === AGED_COIN);
    assert.ok(aged);
    assert.equal(aged.value_usd, "500.00");
    assert.deepEqual([aged.basis_usd, aged.basis_complete, aged.pnl_usd, aged.pnl_multiple], [null, false, null, null]);
    assert.equal(aged.basis_unavailable_reason, "missing_trade_classification");
    await admin.query(`
      UPDATE blast_infra_fixture.activity SET tx_sender = actor WHERE checkpoint = 80001;
      INSERT INTO blast_infra_fixture.dex_swap_volume
        SELECT checkpoint, tx_slot, 1, timestamp_ms, 'cetus', 'pool', coin_type, quote_type, quote_amount, usd_value
        FROM blast_infra_fixture.activity WHERE checkpoint = 80001 AND kind = 'trade_buy';
    `);
    const signed = (await portfolio(await own(KAI), "private, no-store")).coins?.find((coin) => coin.coin_type === AGED_COIN);
    assert.deepEqual([signed?.basis_usd, signed?.basis_complete, signed?.pnl_usd], ["300.00", true, "200.00"]);
  }));

test("a verified purchase after launch starts fresh when the prior position closed before launch", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    await admin.query(`
      INSERT INTO blast_infra_fixture.activity
        SELECT (jsonb_populate_record(NULL::blast_infra_fixture.activity, to_jsonb(a) ||
          jsonb_build_object('checkpoint', 80002, 'kind', 'trade_sell', 'digest', repeat('2',44)))).*
        FROM blast_infra_fixture.activity a WHERE checkpoint = 80001;
      INSERT INTO blast_infra_fixture.activity
        SELECT (jsonb_populate_record(NULL::blast_infra_fixture.activity, to_jsonb(a) ||
          jsonb_build_object('checkpoint', 80003, 'digest', repeat('3',44), 'quote_amount', 200000000, 'usd_value', 200))).*
        FROM blast_infra_fixture.activity a WHERE checkpoint = 80001;
      UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint=80003;
    `);
    await seedTradeReceipts(admin);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_coverage SET first_checkpoint=80003");
    const mine = await portfolio(await own(KAI), "private, no-store");
    const aged = mine.coins?.find((coin) => coin.coin_type === AGED_COIN);
    assert.deepEqual([aged?.basis_usd, aged?.pnl_usd], ["200.00", "300.00"]);
  }));

test("PnL opening rows never multiply a real trade with the same chain coordinates", { skip }, () =>
  withFixture(async ({ admin, own }) => {
    await admin.query(`
      UPDATE blast_infra_fixture.activity SET event_slot = 0 WHERE checkpoint = 80001;
      UPDATE blast_infra_fixture.pnl_receipt_settlements SET event_slot = 0 WHERE checkpoint = 80001;
      UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint = 80002;
      ALTER VIEW chain_read_v1.blast_pnl_activity RENAME TO fixture_pnl_activity;
      CREATE VIEW chain_read_v1.blast_pnl_activity AS
        SELECT * FROM chain_read_v1.fixture_pnl_activity
        UNION ALL
        SELECT opening.* FROM chain_read_v1.activity a
        CROSS JOIN (VALUES ('pnl_opening_balance'), ('pnl_opening_commitment')) AS seed(kind)
        CROSS JOIN LATERAL jsonb_populate_record(NULL::chain_read_v1.fixture_pnl_activity,
          to_jsonb(a) || jsonb_build_object('kind', seed.kind, 'accounting_complete', true)) opening
        WHERE a.checkpoint = 80001 AND a.tx_slot = 0 AND a.event_slot = 0 AND a.part = 0;
      GRANT SELECT ON chain_read_v1.blast_pnl_activity TO blast_web;
    `);
    const mine = await portfolio(await own(KAI), "private, no-store");
    const aged = mine.coins?.find((coin) => coin.coin_type === AGED_COIN);
    assert.ok(aged);
    assert.deepEqual([aged.basis_usd, aged.basis_complete, aged.pnl_usd, aged.pnl_multiple], ["300.00", true, "200.00", "1.6667"]);
  }));

test("OA-30 (amending R3-32-AC-7): a public portfolio is shared 10 s and never stale; /me/portfolio stays private, no-store; a refusal is never cached", { skip }, () =>
  withFixture(async ({ read, own }) => {
    const closed = await read("ghost");
    assert.equal(closed.status, 403);
    assert.equal(closed.headers.get("cache-control"), "no-store");
    const shared = await read("kai");
    assert.equal(shared.status, 200);
    assert.equal(shared.headers.get("cache-control"), "public, s-maxage=10");
    const mine = await own(KAI);
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get("cache-control"), "private, no-store");
    // A token on the public read changes nothing: still the shared answer.
    assert.equal((await read("kai", { authorization: NOVA })).headers.get("cache-control"), "public, s-maxage=10");
  }));

test("OA-25 Q16: a public portfolio's trend shows only its public history; the owner's own view shows all of it", { skip }, () =>
  withFixture(async ({ admin, read, own }) => {
    // A month of Kai's daily snapshots, from $2,000.00 30 days back to $2,300.00 today (+15%).
    await admin.query(
      `INSERT INTO social_portfolio_snapshots (account_id, day, value_usd, committed_usd, claimable_usd, tokens_usd, usdc_usd, sui_usd, taken_at_ms, checkpoint)
       SELECT $1::uuid, d.day, v.value, v.value, 0, 0, 0, 0, (extract(epoch FROM d.day) * 1000)::bigint + 300000, 1
       FROM generate_series(0, 30) AS g(n)
       CROSS JOIN LATERAL (SELECT (to_timestamp($2::bigint / 1000.0) AT TIME ZONE 'UTC')::date - g.n AS day) d
       CROSS JOIN LATERAL (SELECT (2000 + (30 - g.n) * 10)::numeric(20, 2) AS value) v`,
      [FEED_STORY_ACCOUNTS.kai, NOW],
    );
    const closed = await read("ghost");
    const refusal = JSON.stringify(await closed.clone().json());
    await refused(closed, 403, "portfolio_private");
    assert.equal(refusal.includes("trend"), false);
    const full = { days: 30, change_bps: "1500" };
    const mine = await portfolio(await own(KAI), "private, no-store");
    assert.deepEqual([mine.trend?.points.length, mine.trend?.points[0]?.value_usd, mine.trend?.points.at(-1)?.value_usd, mine.trend?.change_bps], [31, "2000.00", "2300.00", "1500"]);
    const empty = { days: 30, points: [], change_bps: null };

    // Kai's row was written just now, so public since now (0211's default): no day before today is public, so no
    // line yet; the owner still sees the month.
    const since = async () => (await admin.query<{ since: Date | null }>("SELECT portfolio_public_since AS since FROM social_accounts WHERE account_id = $1", [FEED_STORY_ACCOUNTS.kai])).rows[0]!.since;
    const opted = await since();
    assert.ok(opted && Math.abs(opted.getTime() - Date.now()) < 60_000);
    assert.deepEqual((await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL)).trend, empty);
    assert.deepEqual((await portfolio(await own(KAI), "private, no-store")).trend, mine.trend);

    // Public since `daysAgo` days (at 01:00 UTC that day): the window starts that UTC day, and the month must fit in it.
    const publicFor = (daysAgo: number) =>
      admin.query("UPDATE social_accounts SET portfolio_public_since = to_timestamp($2::bigint / 1000.0) WHERE account_id = $1", [
        FEED_STORY_ACCOUNTS.kai, (Math.floor(NOW / 86_400_000) - daysAgo) * 86_400_000 + 3_600_000,
      ]);
    await publicFor(20);
    assert.deepEqual((await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL)).trend, empty);
    await publicFor(29);
    assert.deepEqual((await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL)).trend, empty);
    // Thirty days of public history: the same line the owner sees.
    await publicFor(30);
    const shared = await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL);
    assert.deepEqual(shared.trend, mine.trend);
    assert.deepEqual({ days: shared.trend?.days, change_bps: shared.trend?.change_bps }, full);
    // A longer public history shows the same 30 days.
    await publicFor(90);
    assert.deepEqual((await portfolio(await read("kai"), SOCIAL_PUBLIC_FRESH_CACHE_CONTROL)).trend, mine.trend);

    // The owner's view never changed.
    assert.deepEqual((await portfolio(await own(KAI), "private, no-store")).trend, mine.trend);
  }));

test("UI-07: the public read's address list is the owner's, indexed by account and checked against social_wallet_owners", { skip }, () =>
  withFixture(async ({ admin, replica }) => {
    const db = autocommitReader(replica, "social", { prepare: true });
    const owners = async (accountId: string) =>
      (await admin.query<{ address: string }>("SELECT address FROM social_wallet_owners WHERE account_id = $1 ORDER BY address", [accountId]))
        .rows.map((row) => row.address);
    for (const accountId of [FEED_STORY_ACCOUNTS.kai, FEED_STORY_ACCOUNTS.nova, FEED_STORY_ACCOUNTS.ghost]) {
      assert.deepEqual(await readAccountAddresses(db, accountId), await owners(accountId));
    }
    assert.equal((await readAccountAddresses(db, FEED_STORY_ACCOUNTS.kai)).includes(CONTESTED), false);
    assert.equal((await readAccountAddresses(db, FEED_STORY_ACCOUNTS.nova)).includes(CONTESTED), false);
  }));
