import { testClient } from "../../../../../../packages/core/test/fixtures/lib/web-security/client-address.ts";
import { coreCoin, installCoinCatalog, listedCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import {
  seedChainRead,
  type ChainActivityRow,
  type ChainPresalePositionRow,
  type ChainPresaleRow,
} from "../../../../../../packages/core/test/fixtures/modules/database/chain-read-rows.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { advanceWatermark, seedTradeReceipts, urlAs } from "../../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { NO_COST_BASIS, type SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { FEED_STORY_ACCOUNTS, FEED_STORY_PRESALES, FEED_STORY_QUOTE_TYPE, FEED_STORY_WALLETS, seedFeedStory, type FeedStory } from "../../../../../../packages/core/test/fixtures/modules/social/feed/feed-story.ts";
import { createSocialRouteKit, type SocialCaller } from "@blast/server/modules/social/route-kit/route.ts";
import { readCostBasisLedger, UNKNOWN_BASIS } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { periodPnlWithEstimateSchema, pnlReplaySchema, type SocialPnl } from "@blast/core/modules/social/contracts/pnl.ts";
import { createSocialPnlRoutes } from "@blast/server/modules/social/portfolio/pnl-route.ts";
import { publicReplayReader } from "@blast/server/modules/social/portfolio/public-replay.ts";
import { readTraderPortfolios } from "@blast/server/modules/social/home/traders.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { createSocialPortfolioRoute } from "@blast/server/modules/social/portfolio/route.ts";
import { isSocialPortfolio } from "#web/components/social/portfolio-client.ts";
import { pricedFigures, portfolioFigures } from "#web/components/social/portfolio/portfolio-model.ts";
import { PORTFOLIO_TREND_STATEMENTS, readPortfolioSnapshots } from "@blast/server/modules/social/portfolio/trend.ts";
import { hex } from "../../../../../../packages/core/test/kit.ts";

/**
 * Social-feed T-019: `GET /api/social/me/portfolio` over a disposable
 * database with the fixture `chain_read_v1` and the feed story. Kai (A) has
 * two wallets and positions in presales in every state; Nova (B) has one
 * wallet and one position; an unowned wallet has positions too. Indexed wallet
 * balances include cash and arbitrary tokens. Every read runs as `blast_web` on
 * the primary pool the route is given.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-portfolio-app";
const PEPPER = "social-portfolio-fixture-pepper-0123456789abcdef";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const validator = createSocialValidator();
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 6, statementTimeoutMs: 5_000 };
const NOW = Date.now();
const DAY = 86_400_000;
const PRIVATE = "private, no-store";
const SUI = PORTFOLIO_COIN_TYPES.sui;
const USDC = PORTFOLIO_COIN_TYPES.usdc;

const KAI_SECOND_WALLET = hex("ca2");
const SLUSH_SESSION = "s".repeat(43);
const ENDED_PRESALE = hex("5eed0");
const P = FEED_STORY_PRESALES;
const W = FEED_STORY_WALLETS;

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

/** On-chain balances by `owner|coinType`; an owner with nothing gets "0". */
const BALANCES: Readonly<Record<string, string>> = {
  [`${W.kai}|${SUI}`]: "1500000000",
  [`${KAI_SECOND_WALLET}|${SUI}`]: "2000000000",
  [`${W.kai}|${USDC}`]: "10000000",
  [`${KAI_SECOND_WALLET}|${USDC}`]: "5500000",
  [`${W.nova}|${SUI}`]: "1000000000",
  [`${W.anon}|${SUI}`]: "999000000000",
  [`${W.anon}|${USDC}`]: "999000000",
};

function presale(id: string, symbol: string, lifecycle: ChainPresaleRow["lifecycle"], endMs: number): ChainPresaleRow {
  return {
    presale_id: id, sale_token: `${id}::coin::${symbol}`, quote_type: USDC, sale_symbol: symbol,
    sale_name: symbol, sale_icon_url: `https://i.blast.test/${symbol.toLowerCase()}.png`, sale_decimals: 9,
    quote_symbol: "USDC", quote_decimals: 6, lifecycle, start_ms: NOW - 20 * DAY, end_ms: endMs, raise_target: "100000000000",
    min_commitment: "1000000", wallet_cap: null, total_commitments: "0", participants: 0, venue: "cetus", pool_id: null,
    updated_checkpoint: 20_000,
  };
}

function position(
  presaleId: string,
  wallet: string,
  commitment: string,
  minutesAgo: number,
  claim: Readonly<{ tokens: string; refund: string }> | null = null,
): ChainPresalePositionRow {
  return {
    presale_id: presaleId, wallet, commitment, last_commit_ms: NOW - minutesAgo * 60_000,
    claim_digest: claim ? `Claim${presaleId.slice(-4)}${wallet.slice(-4)}`.padEnd(44, "1") : null,
    claimed_tokens: claim?.tokens ?? null, claimed_quote_refund: claim?.refund ?? null, claimed_ms: claim ? NOW - 60_000 : null,
  };
}

/**
 * Kai's positions: open (both wallets, summed), an ended open sale, funded,
 * migrated and cancelled (unclaimed) and an old migrated sale (claimed).
 * Nova: one open position. The unowned wallet: two positions.
 */
async function seedPortfolio(admin: Pool): Promise<void> {
  const since = new Date(NOW - 60 * DAY).toISOString();
  await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, $3)", [
    KAI_SECOND_WALLET, FEED_STORY_ACCOUNTS.kai, since,
  ]);
  await seedChainRead(admin, {
    presales: [presale(ENDED_PRESALE, "DONE", "open", NOW - 60_000)],
    presale_positions: [
      position(P.open, W.kai, "20000000", 10),
      position(P.open, KAI_SECOND_WALLET, "30000000", 5),
      position(ENDED_PRESALE, KAI_SECOND_WALLET, "7000000", 2 * 24 * 60),
      position(P.funded, W.kai, "11000000", 3 * 24 * 60),
      position(P.migratedRecently, W.kai, "40000000", 4 * 24 * 60),
      position(P.cancelled, KAI_SECOND_WALLET, "9000000", 5 * 24 * 60),
      position(P.migratedLongAgo, W.kai, "25000000", 12 * 24 * 60, { tokens: "250000000000", refund: "5000000" }),
      position(P.open, W.nova, "20000000", 8),
      position(P.migratedRecently, W.anon, "5000000000", 30),
      position(P.open, W.anon, "1000000", 15),
    ],
    prices: [
      { coin_type: SUI, usd_price: "3.5", as_of_ms: NOW - 10_000, source: "pyth" },
      // 121 s old at NOW: too old for USD.
      { coin_type: USDC, usd_price: "0.9998", as_of_ms: NOW - 121_000, source: "pyth" },
    ],
  });
}

type Fixture = Readonly<{
  admin: Pool;
  /** The test's own database. */
  url: string;
  story: FeedStory;
  get(headers?: Record<string, string>, query?: string): Promise<Response>;
  getCoins(headers?: Record<string, string>, query?: string): Promise<Response>;
  getHistory(headers: Record<string, string>, query?: string): Promise<Response>;
  getPnl(headers?: Record<string, string>, query?: string): Promise<Response>;
  publicPnl(callsign: string, query?: string): Promise<Response>;
  pnlDown(): Promise<Response>;
  /** The same route over a database whose every read fails. */
  getWithDatabaseDown(headers: Record<string, string>): Promise<Response>;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const { url } = database;
  const admin = createPool(url, { max: 4 });
  const story = await seedFeedStory(admin, { nowMs: NOW });
  await admin.query("UPDATE blast_infra_fixture.presales SET quote_type = $1 WHERE quote_type = $2", [USDC, FEED_STORY_QUOTE_TYPE]);
  await seedPortfolio(admin);
  const webPool = createRuntimePool(urlAs(url, "blast_web"), POOL, "social-portfolio-web");
  try {
    assert.equal((await webPool.query("SELECT current_user AS role")).rows[0]?.role, "blast_web");
    const accounts = new PostgresSocialAccounts(() => webPool);
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: createPrivyTokenVerifier({
        appId: APP_ID,
        verificationKey: keys.publicKey.export({ format: "pem", type: "spki" }).toString(),
      }),
      walletSessions: { live: async (token) => token === SLUSH_SESSION ? { address: KAI_SECOND_WALLET } : null },
      limiter: new PostgresRateLimitEnforcer({ pool: webPool, subjectPepper: PEPPER }),
      accounts,
      primary: () => webPool,
    });
    for (const [key, balance] of Object.entries(BALANCES)) {
      const [owner, coin] = key.split("|");
      await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,$3,80001) ON CONFLICT (coin_type,owner) DO UPDATE SET balance=excluded.balance", [coin, owner, balance]);
      await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner,timestamp_ms) VALUES ($1,$2) ON CONFLICT DO NOTHING", [owner,NOW]);
    }
    const primary = autocommitReader(webPool, "social", { prepare: true });
    const activeWallet = async (caller: SocialCaller) =>
      caller.kind === "wallet" ? caller.address : caller.did === "did:privy:feed-story-kai" ? W.kai : W.nova;
    const route = createSocialPortfolioRoute({
      kit, wallets: accounts, activeWallet, database: () => primary, now: () => NOW,
    });
    const down: ReadableDatabase = {
      read: () => Promise.reject(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })),
    };
    const routeDown = createSocialPortfolioRoute({ kit, wallets: accounts, activeWallet, database: () => down, now: () => NOW });
    const pnlRoutes = createSocialPnlRoutes({ kit, wallets: accounts, database: () => primary, publicReplay: publicReplayReader("profile", () => primary, undefined, () => NOW), now: () => NOW });
    const pnlDown = createSocialPnlRoutes({ kit, wallets: accounts, database: () => down, publicReplay: publicReplayReader("profile", () => down), now: () => NOW });
    const request = (headers: Record<string, string>, query = "") =>
      new Request(`${ORIGIN}/api/social/me/portfolio${query}`, { headers: { "x-forwarded-for": "203.0.113.9", ...headers } });
    await run({
      admin,
      url,
      story,
      get: (headers = {}, query = "") => route.GET(request(headers, query), testClient()),
      getCoins: (headers = {}, query = "") => route.COINS(new Request(`${ORIGIN}/api/social/me/portfolio/coins${query}`, { headers }), testClient()),
      getHistory: (headers, query = "") => route.ACTIVITY(new Request(`${ORIGIN}/api/social/me/history${query}`, { headers }), testClient()),
      getPnl: (headers = {}, query = "") => pnlRoutes.GET(new Request(`${ORIGIN}/api/social/me/pnl${query}`, { headers }), testClient()),
      publicPnl: (callsign, query = "") => pnlRoutes.PUBLIC(new Request(`${ORIGIN}/api/social/profiles/${callsign}/pnl${query}`), testClient()),
      pnlDown: () => pnlDown.GET(new Request(`${ORIGIN}/api/social/me/pnl`, { headers: { authorization: NOVA } }), testClient()),
      getWithDatabaseDown: (headers) => routeDown.GET(request(headers), testClient()),
    });
  } finally {
    await Promise.all([admin.end(), webPool.end()]);
    await database.drop();
  }
}

async function ok(response: Response): Promise<SocialPortfolio> {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(validator.validate("portfolio-response", body).errors, []);
  assert.equal(response.headers.get("cache-control"), PRIVATE);
  assert.ok(response.headers.get("x-request-id"));
  return body as SocialPortfolio;
}

async function refused(response: Response, status: number, code: string, cache = PRIVATE): Promise<Record<string, unknown>> {
  const body = (await response.json()) as { error: { code: string } } & Record<string, unknown>;
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(body.error.code, code);
  assert.deepEqual(validator.validate("error", body).errors, []);
  assert.equal(response.headers.get("cache-control"), cache);
  assert.ok(response.headers.get("x-request-id"));
  return body;
}

const PORTFOLIO_KEYS = ["balances", "positions", "coins", "vesting", "totals", "trend", "wallet_sync", "commitments", "prices_as_of_ms", "unavailable"];

test("T-019-AC-1 (AC-110): A and B each get only their own wallets' data; no parameter selects another account", { skip }, async () => {
  await withFixture(async ({ get, getCoins }) => {
    const kai = await ok(await get({ authorization: KAI }));
    assert.equal(kai.balances?.sui.atoms, "3500000000");
    assert.deepEqual(kai.positions?.map((p) => p.presale_id).sort(), [
      P.open, ENDED_PRESALE, P.funded, P.migratedRecently, P.cancelled, P.migratedLongAgo,
    ].sort());

    const nova = await ok(await get({ authorization: NOVA }));
    assert.deepEqual(nova.balances, { sui: { atoms: "1000000000", usd: "3.50" }, usdc: { atoms: "0", usd: null } });
    assert.deepEqual(nova.positions?.map((p) => [p.presale_id, p.commitment, p.status]), [[P.open, "20000000", "open"]]);
    // Nova authored nothing anyone acted through.
    assert.deepEqual(nova.totals, { people: 0, volume_usd: "0.00" });

    const active = await ok(await get({ authorization: KAI }, "?wallet=active"));
    assert.deepEqual(active.balances, (await ok(await get({ authorization: KAI }, `?wallet=${W.kai}`))).balances);
    assert.equal(active.trend, null, "account-wide history cannot describe one of two linked wallets");
    assert.equal(active.balances?.sui.atoms, BALANCES[`${W.kai}|${SUI}`]);
    const selected = await ok(await get({ authorization: KAI }, `?wallet=${KAI_SECOND_WALLET}`));
    assert.equal(selected.balances?.sui.atoms, "2000000000");
    assert.equal((await ok(await get({ authorization: NOVA }, "?wallet=active"))).trend, null, "even a sole linked wallet cannot claim past account-wide snapshots");
    const slush = { origin: ORIGIN, cookie: `__Host-blast_wallet=${SLUSH_SESSION}` };
    assert.deepEqual((await ok(await get(slush, "?wallet=active"))).balances, selected.balances);
    const slushCoins = await getCoins(slush, "?wallet=active");
    assert.equal(slushCoins.status, 200);
    assert.deepEqual(await slushCoins.json(), await (await getCoins(slush, `?wallet=${KAI_SECOND_WALLET}`)).json());
    assert.equal(selected.positions?.find(p => p.presale_id === P.open)?.commitment, "30000000");
    await refused(await get({ authorization: NOVA }, `?wallet=${W.kai}`), 404, "not_found");

    // An account id, callsign or unrecognized wallet parameter cannot change the owner.
    for (const query of [
      "?callsign=kai", `?account_id=${FEED_STORY_ACCOUNTS.kai}`, `?address=${W.anon}&owner=kai`, "?account=kai",
    ]) {
      assert.deepEqual(await ok(await get({ authorization: NOVA }, query)), nova, query);
    }
    // Never the unowned wallet's data, for anyone.
    for (const body of [kai, nova]) {
      assert.ok(!JSON.stringify(body).includes("999000000"));
      assert.ok(body.positions?.every((p) => p.commitment !== "5000000000" && p.commitment !== "1000000"));
    }
  });
});

test("T-019-AC-2 (AC-111, AC-124): private, no-store; 401 without a valid token with no portfolio field; 409 without an account; 503 when the database is down", { skip }, async () => {
  await withFixture(async ({ get, getWithDatabaseDown }) => {
    for (const headers of [{}, { authorization: "Bearer not-a-token" }, { authorization: "Basic a2FpOmthaQ==" }, { authorization: `${KAI.slice(0, -12)}${KAI.slice(-12) === "A".repeat(12) ? "B" : "A"}${"A".repeat(11)}` }] as Record<string, string>[]) {
      const body = await refused(await get(headers), 401, "unauthorized");
      assert.deepEqual(Object.keys(body), ["error"]);
      assert.ok(PORTFOLIO_KEYS.every((key) => !JSON.stringify(body).includes(`"${key}"`)));
    }
    // Signed in, but no Blast Account: nothing to show and nothing read.
    await refused(await get({ authorization: bearer("did:privy:no-account-yet") }), 409, "account_required");

    const response = await get({ authorization: KAI });
    assert.equal(response.headers.get("cache-control"), PRIVATE);
    assert.deepEqual(Object.keys(await ok(response)), PORTFOLIO_KEYS);

    const down = await getWithDatabaseDown({ authorization: KAI });
    await refused(down.clone(), 503, "service_unavailable");
    assert.ok(Number(down.headers.get("retry-after")) > 0);
  });
});

test("T-019-AC-3 (AC-112, AC-117): balances sum across wallets; a 121 s old price gives no USD; an incomplete wallet snapshot makes balances unavailable", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    const kai = await ok(await get({ authorization: KAI }));
    assert.deepEqual(kai.balances, {
      // 1.5 + 2 SUI at $3.50.
      sui: { atoms: "3500000000", usd: "12.25" },
      // 10 + 5.5 USDC; the USDC price is 121 s old.
      usdc: { atoms: "15500000", usd: null },
    });
    assert.equal(kai.prices_as_of_ms, NOW - 10_000);
    assert.deepEqual(kai.unavailable, []);

    // Exactly 120 s old is still fresh.
    await admin.query("UPDATE blast_infra_fixture.prices SET as_of_ms = $1 WHERE coin_type = $2", [NOW - 120_000, USDC]);
    const fresh = await ok(await get({ authorization: KAI }));
    // 15.5 USDC at $0.9998 = 15.4969 → 15.50.
    assert.deepEqual(fresh.balances?.usdc, { atoms: "15500000", usd: "15.50" });
    assert.equal(fresh.prices_as_of_ms, NOW - 120_000);

    // No price row at all: atoms, no USD, no as-of.
    await admin.query("DELETE FROM blast_infra_fixture.prices");
    const unpriced = await ok(await get({ authorization: KAI }));
    assert.deepEqual(unpriced.balances, { sui: { atoms: "3500000000", usd: null }, usdc: { atoms: "15500000", usd: null } });
    assert.equal(unpriced.prices_as_of_ms, null);

    for (const mode of ["syncing", "stale"] as const) {
      await admin.query("UPDATE blast_infra_fixture.wallet_sync SET status=$1 WHERE owner=$2", [mode,W.kai]);
      const failed = await ok(await get({ authorization: KAI }));
      assert.equal(failed.balances, null, mode);
      assert.equal(failed.prices_as_of_ms, null, mode);
      assert.deepEqual(failed.unavailable, ["balances"], mode);
      // The other parts are still there, never zeroed.
      assert.equal(failed.positions?.length, 6, mode);
      assert.deepEqual(failed.totals, kai.totals, mode);
    }
  });
});

test("T-019-AC-4 (AC-113): open, ended, migrated-unclaimed, cancelled-unclaimed and claimed presales are open, closed, claimable, claimable and delivered", { skip }, async () => {
  await withFixture(async ({ get }) => {
    const kai = await ok(await get({ authorization: KAI }));
    assert.deepEqual(
      kai.positions?.map((p) => [p.symbol, p.status, p.commitment, p.claimed_tokens, p.claimed_quote_refund]),
      [
        // Newest commit first; both wallets' commitments summed.
        ["OPEN", "open", "50000000", null, null],
        ["DONE", "closed", "7000000", null, null],
        ["FUND", "closed", "11000000", null, null],
        ["MIGR", "claimable", "40000000", null, null],
        ["CANC", "claimable", "9000000", null, null],
        ["AGED", "delivered", "25000000", "250000000000", "5000000"],
      ],
    );
    assert.ok(kai.positions?.every((p) => p.quote_symbol === "USDC" && p.quote_decimals === 6 && p.sale_decimals === 9));
  });
});

test("T-019-AC-5 (AC-104): totals count distinct non-voided actors over all the owner's items and sum their known USD", { skip }, async () => {
  await withFixture(async ({ admin, story, get }) => {
    const insert = `INSERT INTO social_attributions
        (tx_digest, entry_id, author_account_id, actor_account_id, action, presale_id, quote_amount, usd_value, occurred_at_ms)
      VALUES ($1, $2, $3, $4, 'commit', $5, '1000000', $6, $7)`;
    // The story: Nova ($100) and Mallory ($50) acted through Kai's why commit.
    // A second item of Kai's: Nova again (no USD), Ghost ($7.25).
    await admin.query(insert, ["FsAttr3".padEnd(44, "1"), story.ids.kaiTieHigh, FEED_STORY_ACCOUNTS.kai, FEED_STORY_ACCOUNTS.nova, P.open, null, NOW - 60_000]);
    await admin.query(insert, ["FsAttr4".padEnd(44, "1"), story.ids.kaiTieHigh, FEED_STORY_ACCOUNTS.kai, FEED_STORY_ACCOUNTS.ghost, P.open, "7.25", NOW - 50_000]);
    // Kai acting through Nova's item counts for Nova, not Kai.
    await admin.query(insert, ["FsAttr5".padEnd(44, "1"), story.ids.novaPlainCommit, FEED_STORY_ACCOUNTS.nova, FEED_STORY_ACCOUNTS.kai, P.open, "30", NOW - 40_000]);
    assert.deepEqual((await ok(await get({ authorization: KAI }))).totals, { people: 3, volume_usd: "157.25" });

    // Void Mallory's and Ghost's: one person (Nova) and only her known USD remain.
    await admin.query(
      "UPDATE social_attributions SET voided_at = now(), void_reason = 'reorg' WHERE tx_digest = ANY($1::text[])",
      [["FsAttr2".padEnd(44, "1"), "FsAttr4".padEnd(44, "1")]],
    );
    assert.deepEqual((await ok(await get({ authorization: KAI }))).totals, { people: 1, volume_usd: "100.00" });
    assert.deepEqual((await ok(await get({ authorization: NOVA }))).totals, { people: 1, volume_usd: "30.00" });
  });
});

const MIGR_COIN = `${P.migratedRecently}::coin::MIGR`;
const AGED_COIN = `${P.migratedLongAgo}::coin::AGED`;
const OPEN_COIN = `${P.open}::coin::OPEN`;

/** Sale coins: Kai holds MIGR in both wallets and AGED in one (a stale price), and no OPEN (a zero row). */
async function seedHoldings(admin: Pool): Promise<void> {
  await seedChainRead(admin, {
    coin_balances: [
      { coin_type: MIGR_COIN, owner: W.kai, balance: "1500000000", updated_checkpoint: 30_100 },
      { coin_type: MIGR_COIN, owner: KAI_SECOND_WALLET, balance: "2500000000", updated_checkpoint: 30_101 },
      { coin_type: AGED_COIN, owner: KAI_SECOND_WALLET, balance: "250000000000", updated_checkpoint: 30_102 },
      { coin_type: OPEN_COIN, owner: W.kai, balance: "0", updated_checkpoint: 30_103 },
      { coin_type: MIGR_COIN, owner: W.nova, balance: "7000000000", updated_checkpoint: 30_104 },
      { coin_type: MIGR_COIN, owner: W.anon, balance: "999000000000", updated_checkpoint: 30_105 },
      // Not a presale's sale coin.
      // A nonzero holding without metadata or a USD price is unknown, not zero dollars.
      { coin_type: `${hex("0ff")}::other::OTHER`, owner: W.kai, balance: "5", updated_checkpoint: 30_106 },
    ],
    prices: [
      { coin_type: MIGR_COIN, usd_price: "0.21", as_of_ms: NOW - 5_000, source: "pool" },
      // 121 s old at NOW: no USD.
      { coin_type: AGED_COIN, usd_price: "0.03", as_of_ms: NOW - 121_000, source: "pool" },
    ],
    vesting_schedules: [
      {
        schedule_id: hex("7e5701"), presale_id: P.migratedRecently, beneficiary: KAI_SECOND_WALLET, total: "100000000000",
        claimed: "0", start_ms: NOW - 3 * DAY, cliff_ms: "0", end_ms: String(NOW + 177 * DAY),
      },
    ],
  });
}

test("T-020-AC-1 (AC-114): sale coins across two wallets are listed once each, balances summed, with USD at a fresh price; a zero balance is absent", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    await seedHoldings(admin);
    await seedTradeReceipts(admin);
    const kai = await ok(await get({ authorization: KAI }));
    assert.deepEqual(kai.coins, [
      // 1.5 + 2.5 MIGR at $0.21. R3-32: the story's claim of MIGR has no commitment behind it, so its cost is
      // unknown. Only 4 of 1,150 MIGR remain without a matching debit, so no remaining basis can be assigned.
      { coin_type: MIGR_COIN, symbol: "MIGR", name: "Migr", decimals: 9, icon_url: "https://i.blast.test/migr.png", presale_id: P.migratedRecently, balance: "4000000000", value_usd: "0.84", value_usd_exact: "0.84", basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null },
      { coin_type: `${hex("0ff")}::other::OTHER`, symbol: "OTHER", name: null, decimals: null, icon_url: null, presale_id: null, balance: "5", value_usd: null, value_usd_exact: null, ...UNKNOWN_BASIS },
      // The AGED price is 121 s old: atoms, no USD. Held with no acquisition at all: an unknown basis.
      { coin_type: AGED_COIN, symbol: "AGED", name: "Aged", decimals: 9, icon_url: "https://i.blast.test/aged.png", presale_id: P.migratedLongAgo, balance: "250000000000", value_usd: null, value_usd_exact: null, ...UNKNOWN_BASIS },
    ]);
    assert.ok(!kai.unavailable.includes("coins"));
    // The coin prices join the oldest price shown (SUI's, 10 s, is older than MIGR's 5 s).
    assert.equal(kai.prices_as_of_ms, NOW - 10_000);
    await admin.query("UPDATE blast_infra_fixture.prices SET as_of_ms = $1 WHERE coin_type = $2", [NOW - 60_000, MIGR_COIN]);
    assert.equal((await ok(await get({ authorization: KAI }))).prices_as_of_ms, NOW - 60_000);

    // Nova sees only her own MIGR; nobody sees the unowned wallet's.
    const nova = await ok(await get({ authorization: NOVA }));
    assert.deepEqual(nova.coins, [{ coin_type: MIGR_COIN, symbol: "MIGR", name: "Migr", decimals: 9, icon_url: "https://i.blast.test/migr.png", presale_id: P.migratedRecently, balance: "7000000000", value_usd: "1.47", value_usd_exact: "1.47", ...UNKNOWN_BASIS }]);
    for (const body of [kai, nova]) assert.ok(!JSON.stringify(body).includes("999000000000"));

    // The coins view failing (absent here) makes coins unavailable on its own.
    await admin.query("ALTER VIEW chain_read_v1.wallet_balances RENAME TO wallet_balances_gone");
    const failed = await ok(await get({ authorization: KAI }));
    assert.equal(failed.coins, null);
    assert.deepEqual(failed.unavailable, ["balances", "coins"]);
    assert.equal(failed.positions?.length, 6);
    assert.deepEqual(failed.vesting, { has_schedule: true, href: null });
    await admin.query("ALTER VIEW chain_read_v1.wallet_balances_gone RENAME TO wallet_balances");
  });
});

test("T-020-AC-2 (AC-115): a schedule for one wallet gives has_schedule and the link; with the view absent or failing, vesting is null and listed", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    await seedHoldings(admin);
    const kai = await ok(await get({ authorization: KAI }));
    assert.deepEqual(kai.vesting, { has_schedule: true, href: null });
    // Nova is nobody's beneficiary.
    assert.deepEqual((await ok(await get({ authorization: NOVA }))).vesting, { has_schedule: false, href: null });

    // blast-infra has not published the view (S-4): vesting is unavailable on its own.
    await admin.query("ALTER VIEW chain_read_v1.vesting_schedules RENAME TO vesting_schedules_gone");
    const absent = await ok(await get({ authorization: KAI }));
    assert.equal(absent.vesting, null);
    assert.deepEqual(absent.unavailable, ["vesting"]);
    assert.equal(absent.coins?.length, 3);
    assert.equal(absent.positions?.length, 6);
    await admin.query("ALTER VIEW chain_read_v1.vesting_schedules_gone RENAME TO vesting_schedules");

    // The view failing at read time (here: its rows cannot be read as the web role).
    await admin.query("REVOKE SELECT ON chain_read_v1.vesting_schedules FROM blast_web");
    const failing = await ok(await get({ authorization: KAI }));
    assert.equal(failing.vesting, null);
    assert.deepEqual(failing.unavailable, ["vesting"]);
    await admin.query("GRANT SELECT ON chain_read_v1.vesting_schedules TO blast_web");
    assert.deepEqual((await ok(await get({ authorization: KAI }))).vesting, { has_schedule: true, href: null });
  });
});

test("R3-24-AC-11 (OA-21): the vesting entry links to the paying sale's website once it has one, and to nothing before", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    await seedHoldings(admin);
    const metadata = (presaleId: string, site: string) => admin.query(
      `INSERT INTO social_sale_metadata (presale_id, site, updated_by_operator, updated_at_ms) VALUES ($1, $2, 'fixture', 1)
       ON CONFLICT (presale_id) DO UPDATE SET site = EXCLUDED.site`,
      [presaleId, site],
    );
    // Another sale's website is not Kai's link: only the sale paying his schedule counts.
    await metadata(P.open, "https://other.example");
    assert.deepEqual((await ok(await get({ authorization: KAI }))).vesting, { has_schedule: true, href: null });
    await metadata(P.migratedRecently, "https://meridian.finance");
    assert.deepEqual((await ok(await get({ authorization: KAI }))).vesting, { has_schedule: true, href: "https://meridian.finance" });
    // Nova is nobody's beneficiary: no entry link, whatever the sales store.
    assert.deepEqual((await ok(await get({ authorization: NOVA }))).vesting, { has_schedule: false, href: null });
    // The site cleared: the entry is back to no link.
    await admin.query("UPDATE social_sale_metadata SET site = NULL WHERE presale_id = $1", [P.migratedRecently]);
    assert.deepEqual((await ok(await get({ authorization: KAI }))).vesting, { has_schedule: true, href: null });
  });
});

/*
 * R3-32: the cost basis behind every P&L. Nova's ledger (the story gives her
 * commits to the open and funded sales and a refund-only claim of the
 * cancelled one) gains five migrated sales of her own, each one state, all
 * priced in the fixture's `chain_read_v1.activity` exactly as blast-infra
 * writes it (commits and claims by the presale pipeline, trades by the
 * market pipeline with the sale's `presale_id`).
 */
const ONLY_CLAIM = hex("b1");
const TRADED = hex("b2");
const GIFTED = hex("b3");
const UNPRICED = hex("b4");
const FREE = hex("b5");
/** T-043: a hidden test sale (no `presales` row), whose activity and coin are still in the views. */
const HIDDEN = hex("b6");
const coinOf = (presaleId: string) => `${presaleId}::coin::C${presaleId.slice(-2)}`;
let ledgerCheckpoint = 70_000;

function ledgerRow(kind: string, presaleId: string, extra: Partial<ChainActivityRow>): ChainActivityRow {
  ledgerCheckpoint += 1;
  const trade = kind.startsWith("trade_");
  return {
    // A trade's `event_slot` is u32::MAX in blast-infra (its transaction's balance slot); the fixture's column is int4.
    checkpoint: ledgerCheckpoint, tx_slot: 0, event_slot: trade ? 1 : 0, part: 0,
    timestamp_ms: NOW - DAY + (ledgerCheckpoint - 70_000) * 60_000, digest: `Cb${ledgerCheckpoint}`.padEnd(44, "1"),
    kind, product: trade ? "market" : "presale", actor: W.nova, tx_sender: W.nova, presale_id: presaleId, coin_type: coinOf(presaleId),
    quote_type: USDC, quote_amount: "0", coin_amount: null, quote_refund: null, usd_value: null, usd_price_as_of_ms: null,
    venue: trade ? "cetus" : null, participants_after: null, total_commitments_after: null, ...extra,
  };
}
const priced = (usd: string) => ({ usd_value: usd, usd_price_as_of_ms: NOW - DAY });
const commitRow = (presaleId: string, quote: string, usd: string) => ledgerRow("presale_commit", presaleId, { quote_amount: quote, ...priced(usd) });
const claimRow = (presaleId: string, tokens: string, refund: string) => ledgerRow("presale_claim", presaleId, { coin_amount: tokens, quote_refund: refund });
const tradeRow = (side: "buy" | "sell", presaleId: string, tokens: string, usd: string) =>
  ledgerRow(`trade_${side}`, presaleId, { coin_amount: tokens, quote_amount: String(BigInt(usd.split(".")[0]!) * 1_000_000n + 1n), ...priced(usd) });
const holdingRow = (presaleId: string, balance: string) => ({ coin_type: coinOf(presaleId), owner: W.nova, balance, updated_checkpoint: ledgerCheckpoint });

async function setBalance(admin: Pool, presaleId: string, balance: string): Promise<void> {
  await admin.query(
    `INSERT INTO blast_infra_fixture.coin_balances (coin_type, owner, balance, updated_checkpoint) VALUES ($1, $2, $3, $4)
     ON CONFLICT (coin_type, owner) DO UPDATE SET balance = EXCLUDED.balance, updated_checkpoint = EXCLUDED.updated_checkpoint`,
    [coinOf(presaleId), W.nova, balance, ledgerCheckpoint],
  );
}

async function seedBasis(admin: Pool): Promise<void> {
  const migrated = (id: string) => ({ ...presale(id, `C${id.slice(-2).toUpperCase()}`, "migrated", NOW - 5 * DAY), sale_token: coinOf(id) });
  const claimed = (id: string, commitment: string, tokens: string) => ({
    ...position(id, W.nova, commitment, 3 * 24 * 60, { tokens, refund: "0" }),
  });
  await seedChainRead(admin, {
    presales: [migrated(ONLY_CLAIM), migrated(TRADED), migrated(GIFTED), migrated(UNPRICED), migrated(FREE)],
    presale_positions: [claimed(ONLY_CLAIM, "1000000000", "1000000000000000"), claimed(TRADED, "100000000", "1000000000000")],
    activity: [
      // AC-1: $1,000 of USDC worth $999.80 at event time, all of it filled: 1,000,000 tokens.
      commitRow(ONLY_CLAIM, "600000000", "599.88"), commitRow(ONLY_CLAIM, "400000000", "399.92"),
      claimRow(ONLY_CLAIM, "1000000000000000", "0"),
      // AC-2's first step: 1,000 tokens claimed for $100.
      commitRow(TRADED, "100000000", "100"), claimRow(TRADED, "1000000000000", "0"),
      tradeRow("buy", UNPRICED, "1000000000000", "300"),
      tradeRow("buy", FREE, "1000000000000", "0"),
      // T-043: a hidden sale's trade is in the log; it is never a basis.
      tradeRow("buy", HIDDEN, "5000000000000", "900"),
    ],
    coin_balances: [
      holdingRow(ONLY_CLAIM, "1000000000000000"), holdingRow(TRADED, "1000000000000"), holdingRow(GIFTED, "5000000000"),
      holdingRow(UNPRICED, "1000000000000"), holdingRow(FREE, "1000000000000"), holdingRow(HIDDEN, "5000000000000"),
    ],
    prices: [
      { coin_type: coinOf(ONLY_CLAIM), usd_price: "0.0042", as_of_ms: NOW - 5_000, source: "pool" },
      { coin_type: coinOf(TRADED), usd_price: "0.5", as_of_ms: NOW - 5_000, source: "pool" },
      { coin_type: coinOf(GIFTED), usd_price: "2", as_of_ms: NOW - 5_000, source: "pool" },
      { coin_type: coinOf(FREE), usd_price: "0.5", as_of_ms: NOW - 5_000, source: "pool" },
      { coin_type: coinOf(HIDDEN), usd_price: "1", as_of_ms: NOW - 5_000, source: "pool" },
    ],
  });
}

const coinRow = (body: SocialPortfolio, presaleId: string) => body.coins?.find((coin) => coin.coin_type === coinOf(presaleId));
const positionRow = (body: SocialPortfolio, presaleId: string) => body.positions?.find((row) => row.presale_id === presaleId);
const basisOf = (row: { basis_usd: string | null; basis_complete: boolean; pnl_usd: string | null; pnl_multiple: string | null } | undefined) =>
  row && { basis_usd: row.basis_usd, basis_complete: row.basis_complete, pnl_usd: row.pnl_usd, pnl_multiple: row.pnl_multiple };

test("summary selection preserves the full wallet history bound and truncation", { skip }, async () => {
  await withFixture(async ({ admin, url }) => {
    await seedBasis(admin);
    const pool = createRuntimePool(urlAs(url, "blast_web"), POOL, "summary-ledger-bound");
    try {
      const db = autocommitReader(pool, "social");
      // FREE has just one event, after several unrelated events. Its summary
      // must not look beyond the full ledger's cap to manufacture complete basis.
      const full = await readCostBasisLedger(db, [W.nova], 3);
      const scoped = await readCostBasisLedger(db, [W.nova], 3, [FREE]);
      assert.equal(full.truncated, true);
      assert.equal(scoped.truncated, full.truncated);
      assert.deepEqual(scoped.rows, full.rows.filter((row) => row.presale_id === FREE));
      const complete = await readCostBasisLedger(db, [W.nova], 100, [FREE]);
      assert.equal(complete.truncated, false);
      assert.equal(complete.rows.length, 1);
      assert.equal(complete.rows[0]?.presale_id, FREE);
      assert.deepEqual(await readCostBasisLedger({ async read() { throw new Error("No positions must skip history entirely"); } }, [W.nova], 3, []), { rows: [], truncated: false });
    } finally {
      await pool.end();
    }
  });
});

test("R3-32-AC-1: a claim alone is based on the commitment's USD at event time, and the multiple is value ÷ basis", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    await seedBasis(admin);
    await seedTradeReceipts(admin);
    const nova = await ok(await get({ authorization: NOVA }));
    // 1,000,000 at $0.0042 = $4,200 over $999.80: +$3,200.20, 4.20084…×. The position carries its coin's figures.
    const expected = { basis_usd: "999.80", basis_complete: true, pnl_usd: "3200.20", pnl_multiple: "4.2008" };
    assert.deepEqual(basisOf(coinRow(nova, ONLY_CLAIM)), expected);
    assert.equal(coinRow(nova, ONLY_CLAIM)?.value_usd, "4200.00");
    assert.deepEqual(basisOf(positionRow(nova, ONLY_CLAIM)), expected);
    // Hidden sale details stay hidden, but a coin in the wallet remains visible.
    assert.deepEqual(basisOf(positionRow(nova, P.open)), NO_COST_BASIS);
    assert.equal(coinRow(nova, HIDDEN)?.presale_id, null);
    assert.equal(coinRow(nova, HIDDEN)?.balance, "5000000000000");
    assert.equal(coinRow(nova, HIDDEN)?.basis_complete, false);
  });
});

test("a vested claim keeps its cost: the coins that unlocked carry their share of what the wallet committed", { skip }, async () => {
  await withFixture(async ({ admin, get, getPnl }) => {
    const profit = async () => (await (await getPnl({ authorization: NOVA })).json() as SocialPnl).assets.find(a => a.coin_type === coinOf(ONLY_CLAIM))?.total_usd;
    await seedBasis(admin);
    await seedTradeReceipts(admin);
    // The claim locked all 1,000,000 coins, and 400,000 reached the wallet later.
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET checkpoint=99000, digest='unlock', received=400000000000000 WHERE coin_type=$1", [coinOf(ONLY_CLAIM)]);
    await setBalance(admin, ONLY_CLAIM, "400000000000000");
    assert.deepEqual(basisOf(coinRow(await ok(await get({ authorization: NOVA })), ONLY_CLAIM)), UNKNOWN_BASIS, "without a schedule nothing says where the claim went");
    await seedChainRead(admin, { vesting_schedules: [{
      share: "participant", schedule_id: hex("7e5702"), presale_id: ONLY_CLAIM, beneficiary: W.nova, total: "1000000000000000",
      claimed: "400000000000000", start_ms: NOW - DAY, cliff_ms: "0", end_ms: String(NOW + DAY),
    }] });
    // The vesting reader is at the wallet's checkpoint and has no event of the schedule, as when it started after it.
    await admin.query(`INSERT INTO watermarks
      SELECT (jsonb_populate_record(w, '{"pipeline":"vesting"}')).* FROM watermarks w WHERE pipeline = 'presale'`);
    assert.equal(await profit(), null, "coins of an unread schedule are no gift");
    // The schedule's own event says these are its coins.
    await admin.query(`INSERT INTO blast_infra_fixture.utility_vesting_events
      SELECT checkpoint - 1000 * (kind = 'created')::int, tx_slot, 0, $2, kind, timestamp_ms, digest, jsonb_build_object('beneficiary', owner, 'amount', received::text)
      FROM blast_infra_fixture.pnl_receipt_movements CROSS JOIN unnest(ARRAY['created', 'claimed']) AS kind WHERE coin_type=$1`, [coinOf(ONLY_CLAIM), hex("7e5702")]);
    await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive = 98999 WHERE pipeline = 'vesting'");
    assert.equal(await profit(), null, "the reader has not reached the coins that arrived");
    // It has now, and is still behind the wallet's own checkpoint: the figure stays.
    await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive = 99000 WHERE pipeline = 'vesting'");
    assert.equal(await profit(), "1280.08");
    // 400,000 at $0.0042 = $1,680 over 40% of $999.80.
    assert.deepEqual(basisOf(coinRow(await ok(await get({ authorization: NOVA })), ONLY_CLAIM)),
      { basis_usd: "399.92", basis_complete: true, pnl_usd: "1280.08", pnl_multiple: "4.2008" });
  });
});

test("R3-32-AC-2, AC-3: buys average, sells take their share at the average, and a full sell leaves `—` (read after every step)", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    await seedBasis(admin);
    await seedTradeReceipts(admin);
    // [rows added, balance after, coin figures at $0.50] — worked by hand: average cost, sells at the average.
    const steps: ReadonlyArray<readonly [ChainActivityRow[], string, Record<string, unknown>]> = [
      // Claimed 1,000 for $100: worth $500.
      [[], "1000000000000", { basis_usd: "100.00", basis_complete: true, pnl_usd: "400.00", pnl_multiple: "5.0000" }],
      // Bought 1,000 for $300: 2,000 for $400, $0.20 each.
      [[tradeRow("buy", TRADED, "1000000000000", "300")], "2000000000000", { basis_usd: "400.00", basis_complete: true, pnl_usd: "600.00", pnl_multiple: "2.5000" }],
      // Bought 500 for $250: 2,500 for $650, $0.26 each.
      [[tradeRow("buy", TRADED, "500000000000", "250")], "2500000000000", { basis_usd: "650.00", basis_complete: true, pnl_usd: "600.00", pnl_multiple: "1.9231" }],
      // Sold 1,000 for $500: they cost 1,000 × $0.26 = $260; 1,500 left for $390, still $0.26 each.
      [[tradeRow("sell", TRADED, "1000000000000", "500")], "1500000000000", { basis_usd: "390.00", basis_complete: true, pnl_usd: "360.00", pnl_multiple: "1.9231" }],
    ];
    for (const [rows, balance, expected] of steps) {
      await seedChainRead(admin, { activity: rows });
      await setBalance(admin, TRADED, balance);
      await seedTradeReceipts(admin);
      const nova = await ok(await get({ authorization: NOVA }));
      assert.deepEqual(basisOf(coinRow(nova, TRADED)), expected, balance);
      assert.deepEqual(basisOf(positionRow(nova, TRADED)), expected, balance);
    }
    // Sold the last 1,500: nothing held, a zero basis, and no P&L or multiple (never infinity or zero).
    await seedChainRead(admin, { activity: [tradeRow("sell", TRADED, "1500000000000", "800")] });
    await setBalance(admin, TRADED, "0");
    await seedTradeReceipts(admin);
    const sold = await ok(await get({ authorization: NOVA }));
    assert.equal(coinRow(sold, TRADED), undefined);
    assert.deepEqual(basisOf(positionRow(sold, TRADED)), { basis_usd: "0.00", basis_complete: true, pnl_usd: null, pnl_multiple: null });
  });
});

test("R3-32-AC-4 and the other states: a transfer in, a coin with no price, a zero basis, and an unreadable ledger", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    await seedBasis(admin);
    await seedTradeReceipts(admin);
    const nova = await ok(await get({ authorization: NOVA }));
    // 5 GFT held with no priced acquisition: incomplete, no multiple, though its value is known.
    assert.equal(coinRow(nova, GIFTED)?.value_usd, "10.00");
    assert.deepEqual(basisOf(coinRow(nova, GIFTED)), UNKNOWN_BASIS);
    // Half again of what TRADED's ledger accounts for arrives by transfer: the known $100 stays, flagged.
    await setBalance(admin, TRADED, "1500000000000");
    assert.deepEqual(basisOf(coinRow(await ok(await get({ authorization: NOVA })), TRADED)), {
      basis_usd: "100.00", basis_complete: false, pnl_usd: null, pnl_multiple: null,
    });
    // Bought for $300, no price row: the basis, and no P&L.
    assert.deepEqual(basisOf(coinRow(nova, UNPRICED)), { basis_usd: "300.00", basis_complete: true, pnl_usd: null, pnl_multiple: null });
    // Bought at $0: a known zero basis, so no P&L and no multiple.
    assert.deepEqual(basisOf(coinRow(nova, FREE)), { basis_usd: "0.00", basis_complete: true, pnl_usd: null, pnl_multiple: null });

    // The activity view failing: every basis is unknown, and the portfolio still answers every part.
    await admin.query("ALTER VIEW chain_read_v1.blast_pnl_activity RENAME TO activity_gone");
    const failed = await ok(await get({ authorization: NOVA }));
    assert.deepEqual(failed.unavailable, []);
    assert.ok(failed.coins!.length > 0 && failed.coins!.every((coin) => JSON.stringify(basisOf(coin)) === JSON.stringify(UNKNOWN_BASIS)));
    assert.ok(failed.positions!.every((row) => JSON.stringify(basisOf(row)) === JSON.stringify(UNKNOWN_BASIS)));
    await admin.query("ALTER VIEW chain_read_v1.activity_gone RENAME TO blast_pnl_activity");
  });
});

/** The account's day `daysAgo` before today (UTC), as the daily snapshot writes it: valued at `value_usd`, or skipped. */
async function snapshotRow(admin: Pool, accountId: string, daysAgo: number, value_usd: string | null): Promise<void> {
  const day = new Date((Math.floor(NOW / DAY) - daysAgo) * DAY).toISOString().slice(0, 10);
  const takenAt = Date.parse(`${day}T00:05:00.000Z`);
  await admin.query(
    `INSERT INTO social_portfolio_snapshots (account_id, day, value_usd, committed_usd, claimable_usd, tokens_usd, usdc_usd, sui_usd,
       skipped, taken_at_ms, checkpoint, prices_as_of_ms)
     SELECT $1::uuid, $2::date, v.value, v.value, v.zero, v.zero, v.zero, v.zero, CASE WHEN v.value IS NULL THEN 'price_missing' END, $4::bigint, 1,
       CASE WHEN v.value IS NULL THEN NULL ELSE $4::bigint - 1000 END
     FROM (SELECT $3::numeric AS value, CASE WHEN $3::numeric IS NULL THEN NULL ELSE 0 END AS zero) v`,
    [accountId, day, value_usd, takenAt],
  );
}

test("OA-25 Q16: the portfolio's trend is the account's daily snapshots: empty until a month exists, then 30 days and the exact change", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    const empty = { days: 30, points: [], change_bps: null };
    assert.deepEqual((await ok(await get({ authorization: KAI }))).trend, empty);
    // 30 valued days, today back to 29 days ago: not a month yet (no day 30 days before the newest).
    for (let daysAgo = 0; daysAgo < 30; daysAgo += 1) await snapshotRow(admin, FEED_STORY_ACCOUNTS.kai, daysAgo, `${1000 + (29 - daysAgo) * 6}.00`);
    assert.deepEqual((await ok(await get({ authorization: KAI }))).trend, empty);
    // The 31st day back: the line, oldest first, and the change from $1,000.00 to $1,174.00 (+17.40%).
    await snapshotRow(admin, FEED_STORY_ACCOUNTS.kai, 30, "1000.00");
    const kai = await ok(await get({ authorization: KAI }));
    assert.equal(kai.trend?.points.length, 31);
    assert.deepEqual([kai.trend?.points[0]?.value_usd, kai.trend?.points.at(-1)?.value_usd, kai.trend?.change_bps], ["1000.00", "1174.00", "1740"]);
    assert.deepEqual(kai.unavailable, []);
    // Another account's snapshots are never in it, and Nova's own (fewer than a month) give her no line.
    await snapshotRow(admin, FEED_STORY_ACCOUNTS.nova, 0, "5.00");
    await snapshotRow(admin, FEED_STORY_ACCOUNTS.nova, 30, "1.00");
    assert.deepEqual((await ok(await get({ authorization: KAI }))).trend, kai.trend);
    assert.deepEqual((await ok(await get({ authorization: NOVA }))).trend, { days: 30, points: [{ day: kai.trend!.points[0]!.day, value_usd: "1.00" }, { day: kai.trend!.points[30]!.day, value_usd: "5.00" }], change_bps: "40000" });
    // Today skipped (a missing price): yesterday's line, never today's holdings at an old price.
    await admin.query("DELETE FROM social_portfolio_snapshots WHERE account_id = $1 AND day = $2::date", [FEED_STORY_ACCOUNTS.kai, kai.trend!.points[30]!.day]);
    await snapshotRow(admin, FEED_STORY_ACCOUNTS.kai, 0, null);
    await snapshotRow(admin, FEED_STORY_ACCOUNTS.kai, 31, "900.00");
    const yesterday = await ok(await get({ authorization: KAI }));
    assert.deepEqual([yesterday.trend?.points.length, yesterday.trend?.points[0]?.value_usd, yesterday.trend?.points.at(-1)?.value_usd], [31, "900.00", "1168.00"]);
    // The snapshots unreadable (a grant revoked): the trend is unavailable on its own, never an empty line.
    await admin.query("REVOKE SELECT ON social_portfolio_snapshots FROM blast_web");
    const unreadable = await ok(await get({ authorization: KAI }));
    assert.deepEqual([unreadable.trend, unreadable.unavailable], [null, ["trend"]]);
    assert.equal(unreadable.positions?.length, 6);
    await admin.query("GRANT SELECT ON social_portfolio_snapshots TO blast_web");
  });
});

test("OA-25 Q16: the trend read pages an account's 400 days newest first by keyset, as blast_web and blast_replica, index-only", { skip }, async () => {
  await withFixture(async ({ admin, url }) => {
    // 400 days for Kai, every 7th skipped; a year for Nova in the same key range.
    await admin.query(
      `INSERT INTO social_portfolio_snapshots (account_id, day, value_usd, committed_usd, claimable_usd, tokens_usd, usdc_usd, sui_usd, skipped, taken_at_ms, checkpoint)
       SELECT a.account_id, d.day, v.value, v.value, v.zero, v.zero, v.zero, v.zero, CASE WHEN v.value IS NULL THEN 'price_missing' END,
         (extract(epoch FROM d.day) * 1000)::bigint + 300000, 1
       FROM (VALUES ($1::uuid, 400), ($2::uuid, 365)) AS a(account_id, days)
       CROSS JOIN LATERAL generate_series(0, a.days - 1) AS g(n)
       CROSS JOIN LATERAL (SELECT (to_timestamp($3::bigint / 1000.0) AT TIME ZONE 'UTC')::date - g.n AS day) d
       CROSS JOIN LATERAL (SELECT CASE WHEN g.n % 7 = 3 THEN NULL ELSE (1000 + g.n)::numeric(20, 2) END AS value,
         CASE WHEN g.n % 7 = 3 THEN NULL ELSE 0 END AS zero) v`,
      [FEED_STORY_ACCOUNTS.kai, FEED_STORY_ACCOUNTS.nova, NOW],
    );
    await admin.query("VACUUM ANALYZE social_portfolio_snapshots");
    const expected = (await admin.query<{ day: string; value_usd: string }>(
      "SELECT day::text AS day, value_usd::text AS value_usd FROM social_portfolio_snapshots WHERE account_id = $1 AND value_usd IS NOT NULL ORDER BY day DESC",
      [FEED_STORY_ACCOUNTS.kai],
    )).rows;
    assert.equal(expected.length, 400 - 57);
    const tomorrow = new Date((Math.floor(NOW / DAY) + 1) * DAY).toISOString().slice(0, 10);
    for (const role of ["blast_web", "blast_replica"] as const) {
      const pool = createRuntimePool(urlAs(url, role), POOL, `snapshot-paging-${role}`);
      try {
        const db = autocommitReader(pool, "social", { prepare: true });
        const walked: Array<{ day: string; value_usd: string }> = [];
        let before = tomorrow;
        for (;;) {
          const page = await readPortfolioSnapshots(db, FEED_STORY_ACCOUNTS.kai, { before, since: null, limit: 50 });
          walked.push(...page);
          if (page.length < 50) break;
          before = page.at(-1)!.day;
        }
        assert.deepEqual(walked, expected, role);
        // A bounded window: `since` is inclusive, `before` exclusive.
        const window = await readPortfolioSnapshots(db, FEED_STORY_ACCOUNTS.kai, { before: expected[0]!.day, since: expected[9]!.day, limit: 50 });
        assert.deepEqual(window, expected.slice(1, 10), role);
      } finally {
        await pool.end();
      }
    }
    // One range of the key, answered from the index alone (sequential scans off, so a small table still shows the access path;
    // the launch-scale plan is `loadtest/social-portfolio-snapshot-scale.ts`'s).
    const client = await admin.connect();
    let plan: string;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL enable_seqscan = off");
      plan = (await client.query<{ "QUERY PLAN": string }>(`EXPLAIN ${PORTFOLIO_TREND_STATEMENTS.snapshots}`, [FEED_STORY_ACCOUNTS.kai, tomorrow, "-infinity", 32]))
        .rows.map((row) => row["QUERY PLAN"]).join("\n");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    assert.match(plan, /Index Only Scan Backward using social_portfolio_snapshots_pkey/);
    assert.doesNotMatch(plan, /Seq Scan|Sort/);
  });
});


test("claimable dollars use only remaining tokens and refunds across partially claimed wallets", { skip }, () =>
  withFixture(async ({ admin, get }) => {
    const saleToken = (await admin.query("SELECT sale_token FROM chain_read_v1.presales WHERE presale_id = $1", [P.migratedRecently])).rows[0].sale_token;
    await admin.query("UPDATE blast_infra_fixture.presale_positions SET claimable_tokens = 12500000000, claimable_quote_refund = 5000000 WHERE presale_id = $1 AND wallet = $2", [P.migratedRecently, W.kai]);
    await admin.query("UPDATE blast_infra_fixture.presale_positions SET claimable_tokens = 0, claimable_quote_refund = commitment WHERE presale_id = $1", [P.cancelled]);
    await seedChainRead(admin, {
      presale_positions: [{ ...position(P.migratedRecently, KAI_SECOND_WALLET, "80000000", 10, { tokens: "42000000000", refund: "0" }), claimable_tokens: "0", claimable_quote_refund: "0" }],
      prices: [{ coin_type: saleToken, usd_price: "2", as_of_ms: NOW - 1_000, source: "pool" }],
      coin_balances: [{ coin_type: saleToken, owner: KAI_SECOND_WALLET, balance: "42000000000", updated_checkpoint: 20_000 }],
    });
    const body = await ok(await get({ authorization: KAI }));
    assert.deepEqual(body.commitments, { committed_usd: "68.00", claimable_usd: "39.00" });
    assert.equal(body.coins?.find((coin) => coin.coin_type === saleToken)?.value_usd, "84.00");
    assert.ok(body.positions?.every((row) => !("claimable" in row))); // Internal pricing inputs stay out of the response contract.
    await admin.query("UPDATE blast_infra_fixture.presale_positions SET claimable_tokens = NULL WHERE presale_id = $1 AND wallet = $2", [P.migratedRecently, W.kai]);
    assert.equal((await ok(await get({ authorization: KAI }))).commitments?.claimable_usd, null);
  }),
);

test("older infra views leave claimable dollars unknown while the rest of the portfolio still loads", { skip }, () =>
  withFixture(async ({ admin, get }) => {
    await admin.query("ALTER VIEW chain_read_v1.presale_positions RENAME TO presale_positions_new");
    await admin.query(`CREATE VIEW chain_read_v1.presale_positions AS SELECT presale_id, wallet, commitment, last_commit_ms,
      claim_digest, claimed_tokens, claimed_quote_refund, claimed_ms FROM blast_infra_fixture.presale_positions`);
    await admin.query("GRANT SELECT ON chain_read_v1.presale_positions TO blast_web");
    const body = await ok(await get({ authorization: KAI }));
    assert.deepEqual(body.commitments, { committed_usd: "68.00", claimable_usd: null, known_claimable_usd: "0.00" });
    assert.equal(body.positions?.length, 6);
  }),
);

test("a second dollar coin's commitments and refunds count at par even when the indexed price expires", { skip }, () =>
  withFixture(async ({ admin, get }) => {
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1,quote_symbol='BUCK' WHERE presale_id = ANY($2::text[])", [listedType("BUCK"), [P.open, P.cancelled]]);
    await admin.query("UPDATE blast_infra_fixture.presale_positions SET claimable_tokens=0,claimable_quote_refund=5000000 WHERE presale_id=$1", [P.migratedRecently]);
    await admin.query("UPDATE blast_infra_fixture.presale_positions SET claimable_tokens=0,claimable_quote_refund=commitment WHERE presale_id=$1", [P.cancelled]);
    await seedChainRead(admin, {
      prices: [{ coin_type: listedType("BUCK"), usd_price: "0.98", as_of_ms: NOW - 1_000, source: "pyth" }],
      coin_balances: [{ coin_type: listedType("BUCK"), owner: W.kai, balance: "400000000", updated_checkpoint: 20_000 }],
    });

    const full = await ok(await get({ authorization: KAI }));
    assert.equal(full.positions?.find((row) => row.presale_id === P.open)?.commitment, "50000000");
    assert.equal(full.coins?.find((coin) => coin.coin_type === listedType("BUCK"))?.value_usd, "392.00");
    assert.deepEqual(full.commitments, { committed_usd: "68.00", claimable_usd: "14.00" });
    assert.equal(portfolioFigures(full).total?.toFixed(2), "501.75");

    const summary = await ok(await get({ authorization: KAI }, "?view=summary"));
    assert.deepEqual(summary.commitments, { committed_usd: "68.00", claimable_usd: "14.00" });
    assert.equal(portfolioFigures(summary).total?.toFixed(2), "501.75");

    await admin.query("UPDATE blast_infra_fixture.prices SET as_of_ms=$1 WHERE coin_type=$2", [NOW - 121_000, listedType("BUCK")]);
    const stale = await ok(await get({ authorization: KAI }));
    assert.deepEqual(stale.commitments, { committed_usd: "68.00", claimable_usd: "14.00" });
  }),
);

test("mixed priced positions and claim refunds retain known subtotals in full and summary responses", { skip }, async () => {
  await withFixture(async ({ admin, get }) => {
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1,quote_symbol='TSUI',quote_decimals=9 WHERE presale_id=$2", [`${hex("123")}::test_sui::TEST_SUI`, P.open]);
    await admin.query("UPDATE blast_infra_fixture.presale_positions SET claimable_tokens=1000000000,claimable_quote_refund=5000000 WHERE presale_id=$1", [P.migratedRecently]);
    await admin.query("UPDATE blast_infra_fixture.presale_positions SET claimable_tokens=0,claimable_quote_refund=commitment WHERE presale_id=$1", [P.cancelled]);
    for (const query of ["", "?view=summary"]) {
      const body = await ok(await get({ authorization: KAI }, query));
      assert.equal(isSocialPortfolio(body), true);
      assert.deepEqual(body.commitments, { committed_usd: null, claimable_usd: null, known_committed_usd: "18.00", known_claimable_usd: "14.00" });
      assert.equal(portfolioFigures(body).total, null);
      assert.deepEqual(pricedFigures(body)?.total, 59.75);
    }
  });
});

test("TEST_SUI stays in raw balances and is absent from linked wallets during sync", { skip }, async () => {
  await withFixture(async ({ admin, get, getCoins }) => {
    const coin = "0x963331df9a26c8674c33eb97655fe44807d5ff1aa4092bcbe2bdbe044b17b03d::test_sui::TEST_SUI";
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,name,symbol,decimals) VALUES ($1,'TEST_SUI','TSUI',9)", [coin]);
    await seedChainRead(admin, { coin_balances: [
      { coin_type: coin, owner: W.kai, balance: "6000000000000000", updated_checkpoint: 80001 },
      { coin_type: coin, owner: KAI_SECOND_WALLET, balance: "4000000000000000", updated_checkpoint: 80001 },
      { coin_type: coin, owner: W.anon, balance: "999000000000000000", updated_checkpoint: 80001 },
    ] });
    const portfolio = await ok(await get({ authorization: KAI }));
    assert.equal(portfolio.coins?.some((row) => row.coin_type === coin), false);
    const page = await (await getCoins({ authorization: KAI }, "?q=TSUI")).json();
    assert.deepEqual(page.coins, []);
    assert.equal(portfolio.wallet_sync?.status, "ready");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM chain_read_v1.coin_balances WHERE coin_type=$1", [coin])).rows[0].n, 3);
    await admin.query("DELETE FROM blast_infra_fixture.wallet_sync WHERE owner=$1", [W.kai]);
    const pending = await ok(await get({ authorization: KAI }));
    assert.equal(pending.wallet_sync?.status, "syncing");
    assert.equal(pending.balances, null);
    assert.equal(pending.coins?.some((row) => row.coin_type === coin), false);
  });
});

test("unpriced pool quotes remain unavailable in full, summary and paginated holdings", { skip }, async () => {
  await withFixture(async ({ admin, get, getCoins }) => {
    await seedHoldings(admin);
    await seedTradeReceipts(admin);
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1,pool_id=$2 WHERE presale_id=$3", [`${hex("123")}::test_sui::TEST_SUI`, hex("777"), P.migratedRecently]);
    await admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type=$1", [MIGR_COIN]);
    const full = await ok(await get({ authorization: KAI }));
    assert.equal(full.coins?.find((coin) => coin.coin_type === MIGR_COIN)?.value_usd, null);
    const summary = await ok(await get({ authorization: KAI }, "?view=summary"));
    assert.equal(summary.coin_summary?.value_usd, null);
    assert.equal(Number(summary.coin_summary?.known_value_usd), (full.coins ?? []).reduce((sum, coin) => sum + Number(coin.value_usd ?? 0), 0));
    assert.equal((await (await getCoins({ authorization: KAI }, "?q=MIGR")).json()).coins.find((coin: { coin_type: string }) => coin.coin_type === MIGR_COIN).value_usd, null);
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1 WHERE presale_id=$2", [SUI, P.migratedRecently]);
    assert.equal((await ok(await get({ authorization: KAI }))).coins?.find((coin) => coin.coin_type === MIGR_COIN)?.value_usd, null);
    assert.equal((await (await getCoins({ authorization: KAI }, "?q=MIGR")).json()).coins.find((coin: { coin_type: string }) => coin.coin_type === MIGR_COIN).value_usd, null);
  });
});



test("coin pages rank linked wallets, limit transfer, and search beyond the first page", { skip }, async () => {
  await withFixture(async ({ admin, getCoins, get }) => {
    const headers = { authorization: KAI };
    await admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type=$1", [USDC]);
    assert.equal((await (await getCoins(headers, "?q=USDC")).json()).coins[0].value_usd, "15.50");
    const types = Array.from({ length: 103 }, (_, i) => `${hex(String(i + 1000))}::coin::C${i + 1}`);
    for (let i = 0; i < types.length; i++) {
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,name,symbol,decimals) VALUES ($1,$2,$3,0)", [types[i], i === 102 ? "Literal%coin" : `Holding ${i + 1}`, `C${i + 1}`]);
      await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,$3,80001)", [types[i], W.kai, i + 1]);
      await admin.query("INSERT INTO blast_infra_fixture.prices VALUES ($1,1,$2,'fixture')", [types[i], i === 0 ? NOW - 121_000 : NOW]);
    }
    await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,10000,80001)", [types[0], KAI_SECOND_WALLET]);
    await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,20000,80001)", [types[1], KAI_SECOND_WALLET]);
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance=20002 WHERE coin_type=$1 AND owner=$2", [types[2], W.kai]);
    await admin.query("UPDATE blast_infra_fixture.coin_metadata SET decimals=6 WHERE coin_type=$1", [types[96]]);
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance=999999 WHERE coin_type=$1", [types[96]]);
    assert.equal((await (await getCoins(headers, "?q=holding%2097&hide_small=true")).json()).total, 0);
    assert.equal((await (await getCoins(headers, "?q=holding%2097&hide_small=false")).json()).total, 1);
    await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,1,80001)", [types[96], KAI_SECOND_WALLET]);
    assert.equal((await (await getCoins(headers, "?q=holding%2097&hide_small=true")).json()).coins[0].balance, "1000000", "linked balances aggregate before the whole-coin cutoff");
    const response = await getCoins(headers);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), PRIVATE);
    const first = await response.json();
    assert.equal(first.page_size, 20);
    assert.equal(first.coins.length, 20);
    const others = first.coins.filter((coin: { coin_type: string }) => types.includes(coin.coin_type));
    assert.equal(first.coins[0].coin_type, types[1]);
    assert.equal(others[0].coin_type, types[1]);
    assert.equal(others[0].balance, "20002");
    assert.equal(others[0].value_usd, "20002.00");
    assert.equal(others[1].coin_type, types[2]);
    assert.equal(others[1].value_usd, "20002.00");
    assert.ok(others.slice(0, -1).every((coin: {value_usd: string | null}, index: number) => Number(coin.value_usd ?? -1) >= Number(others[index + 1].value_usd ?? -1)));
    const seen = new Set<string>();
    let previousValue = Infinity;
    for (let page = 1; page <= Math.ceil(first.total / 20); page++) {
      const body = await (await getCoins(headers, `?page=${page}`)).json();
      assert.equal(body.total, first.total);
      assert.ok(body.coins.length <= 20);
      for (const coin of body.coins) {
        const value = coin.value_usd === null ? -1 : Number(coin.value_usd);
        assert.ok(previousValue >= value, "USD ordering continues across page boundaries");
        previousValue = value;
        assert.ok(!seen.has(coin.coin_type));
        seen.add(coin.coin_type);
      }
    }
    assert.equal(seen.size, first.total);
    const match = await (await getCoins(headers, "?page=99&q=holding%2097")).json();
    assert.equal(match.total, 1);
    assert.equal(match.page, 1);
    assert.equal(match.coins[0].coin_type, types[96]);
    assert.equal((await (await getCoins(headers, "?q=%25")).json()).total, 1);
    assert.equal((await (await getCoins(headers, "?q=no-such-coin")).json()).total, 0);
    const unpriced = await (await getCoins(headers, "?q=C1")).json();
    assert.ok(unpriced.coins.some((coin: {coin_type: string; value_usd: string | null}) => coin.coin_type === types[0] && coin.value_usd === null));
    assert.equal(unpriced.coins.at(-1).value_usd, null);
    const full = await ok(await get(headers));
    const summary = await ok(await get(headers, "?view=summary"));
    assert.deepEqual(summary.coins, []);
    assert.deepEqual(summary.positions, full.positions, "summary retains exact position cost basis");
    assert.deepEqual(summary.balances, full.balances);
    assert.deepEqual(summary.commitments, full.commitments);
    assert.equal(summary.coin_summary?.value_usd, null);
    assert.equal(summary.coin_summary?.today, null);
    assert.equal(Number(summary.coin_summary?.known_value_usd), (full.coins ?? []).reduce((sum, coin) => sum + Number(coin.value_usd ?? 0), 0));
    assert.ok(JSON.stringify(summary).length < JSON.stringify(full).length / 2);
    assert.equal((await getCoins()).status, 401);
    for (const query of ["?page=0", "?page=-1", "?page=1.5", "?page=2147483648", "?hide_small=yes", `?q=${"x".repeat(201)}`]) assert.equal((await getCoins(headers, query)).status, 400);
    const nova = await (await getCoins({ authorization: NOVA })).json();
    assert.ok(!nova.coins.some((coin: { coin_type: string }) => types.includes(coin.coin_type)));
    assert.deepEqual(await (await getCoins(headers, "?page=999999999&q=no-such-coin")).json(), { total: 0, page: 1, page_size: 20, wallet_has_coins: true, coins: [] });
  });
});


test("canonical positive balances bypass cutoff before paging, but zero and copycat tickers do not", { skip }, async (t) => {
  // More coins than one page of 20 holds.
  const plain = LISTED_COIN_ROWS.find((row) => row.symbol === "HARBOR")!;
  const more = Array.from({ length: 10 }, (_, index) => ({
    ...plain, coin_type: `${hex(`ab${index}`)}::more::MORE`, symbol: `MORE${index}`, position: LISTED_COIN_ROWS.length + index,
  }));
  installCoinCatalog([...LISTED_COIN_ROWS, ...more]);
  t.after(() => { installCoinCatalog(LISTED_COIN_ROWS); });
  await withFixture(async ({ admin, getCoins }) => {
    const core = listedCoins().filter(coin => coin.symbol !== "USDC" && coin.symbol !== "SUI");
    for (const coin of core) {
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,name,symbol,decimals) VALUES ($1,$2,$2,9)", [coin.coinType, coin.symbol]);
      await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,1,80001)", [coin.coinType, W.kai]);
    }
    const fake = `${hex("dead") }::coin::BROOK`;
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,name,symbol,decimals) VALUES ($1,'Brook','BROOK',9)", [fake]);
    await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,1,80001)", [fake, W.kai]);
    const headers = { authorization: KAI };
    assert.equal((await (await getCoins(headers, `?hide_small=true&q=${fake}`)).json()).total, 0);
    const first = await (await getCoins(headers, "?hide_small=true")).json();
    const later = await Promise.all(Array.from({ length: Math.ceil(listedCoins().length / 20) - 1 }, async (_, index) => (await getCoins(headers, `?hide_small=true&page=${index + 2}`)).json()));
    assert.equal(first.coins.length, 20);
    assert.equal(first.total, listedCoins().length);
    assert.deepEqual(first.coins.slice(0, 2).map((coin: { symbol: string }) => coin.symbol), ["USDC", "SUI"]);
    const types = new Set([first, ...later].flatMap((page: { coins: { coin_type: string }[] }) => page.coins).map(coin => coin.coin_type));
    for (const coin of listedCoins()) assert.ok(types.has(coin.coinType));
    const found = await (await getCoins(headers, "?hide_small=true&q=vaultbtc")).json();
    assert.equal(found.total, 1);
    assert.equal(found.coins[0].balance, "1");
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance=0 WHERE coin_type=$1", [core[1]!.coinType]);
    assert.equal((await (await getCoins(headers, `?hide_small=true&q=${core[1]!.coinType}`)).json()).total, 0);
  });
});


test("empty wallets list no coins so the client can show its empty state", { skip }, async () => {
  await withFixture(async ({ admin, getCoins }) => {
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE owner = ANY($1::text[])", [[W.kai, KAI_SECOND_WALLET]]);
    for (const query of ["", "?hide_small=true", "?q=usdsui&hide_small=true"]) {
      assert.deepEqual(await (await getCoins({ authorization: KAI }, query)).json(), { total: 0, page: 1, page_size: 20, wallet_has_coins: false, coins: [] });
    }
  });
});

test("live markets exclude test-quoted launches from profiles, wallets, periods and replays", { skip }, async () => {
  await withFixture(async ({ admin, getPnl, getHistory, publicPnl }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    await seedChainRead(admin, { activity: [tradeRow("buy", TRADED, "1000000000", "100"), tradeRow("sell", TRADED, "1000000000", "145")] });
    await seedTradeReceipts(admin);
    const get = (query: string) => getPnl({ authorization: NOVA }, "?" + query);
    assert.equal((await (await get("markets=live")).json()).totals.realized_usd, "45.00");
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1 WHERE presale_id=$2", [CREATE_TEST_SUI_QUOTE_TYPE, TRADED]);
    assert.equal((await (await get("")).json()).totals.realized_usd, "0.00");
    assert.deepEqual((await (await get("replay=all")).json()).trades, []);
    assert.deepEqual((await (await publicPnl("nova", "")).json()).assets, []);
    const history = await (await getHistory({ authorization: NOVA })).json();
    assert.deepEqual(history.events.map((e: { kind: string }) => e.kind), ["trade_sell", "trade_buy"]);
    for (const suffix of ["", "&card=portfolio", "&wallet=" + W.nova]) {
      const result = await (await get("markets=live" + suffix)).json();
      assert.deepEqual(result.assets, []);
      assert.equal(result.totals.realized_usd, "0.00");
    }
    for (const period of ["1w", "1m"]) {
      const result = await (await get("markets=live&period=" + period + "&estimate=1")).json();
      assert.equal(result.realized_usd, "0.00");
      assert.equal(result.estimate.realized_usd, "0.00");
    }
    assert.deepEqual((await (await get("markets=live&replay=all")).json()).trades, []);
    assert.deepEqual((await (await publicPnl("nova", "?markets=live")).json()).assets, []);
    for (const query of ["markets=bad", "markets=live&markets=live"]) assert.equal((await get(query)).status, 400);
  });
});

test("selecting a linked wallet isolates its closed trade from the account total", { skip }, async () => {
  await withFixture(async ({ admin, getPnl, publicPnl }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const roundTrip = (actor: string, sale: string) => [
      tradeRow("buy", TRADED, "1000000000", "100"),
      tradeRow("sell", TRADED, "1000000000", sale),
    ].map((row) => ({ ...row, actor, tx_sender: actor }));
    await seedChainRead(admin, { activity: [...roundTrip(W.kai, "145"), ...roundTrip(KAI_SECOND_WALLET, "90")] });
    await seedTradeReceipts(admin);
    for (const [wallet, expected] of [[W.kai, "45.00"], [KAI_SECOND_WALLET, "-10.00"], [undefined, "35.00"]] as const) {
      const only = wallet ? "&wallet=" + wallet : "";
      const result = await getPnl({ authorization: KAI }, only.replace("&", "?"));
      assert.equal(result.status, 200);
      const body = await result.json();
      assert.equal(body.wallet, wallet);
      assert.deepEqual(body.assets[0].last_closed_trade, wallet ? { invested_usd: "100.00", realized_usd: expected, bought: true, prices: [1e-7, wallet === W.kai ? 1.45e-7 : 9e-8] } : undefined);
      assert.equal(body.totals.total_usd, expected);
      assert.equal(body.assets[0].tracked_balance, "0");
      // The card's replay counts the same wallets.
      const replay = "replay=coin&trade=all&coin=" + encodeURIComponent(body.assets[0].coin_type) + only;
      const owners = pnlReplaySchema.parse(await (await getPnl({ authorization: KAI }, "?" + replay)).json());
      const { points, trades } = owners;
      if (!wallet) assert.deepEqual(await (await publicPnl("kai", "?" + replay)).json(), owners, "a visitor's card plays what the owner's does");
      assert.deepEqual([points.at(-1)!.pnl_usd, trades.length], [Number(expected), wallet ? 2 : 4]);
      for (const bad of ["&trade=open", "&range=1w&replay=1w"]) assert.equal((await getPnl({ authorization: KAI }, "?" + replay + bad)).status, 400);
    }
    assert.equal((await getPnl({ authorization: KAI }, "?replay=1w&trade=open")).status, 400);
    assert.equal((await getPnl({ authorization: KAI }, "?replay=1w&wallet=" + W.kai)).status, 200);
    // Somebody else's wallet and one that does not exist get one answer, so it never says who holds a wallet.
    const [taken, unknown] = [W.nova, hex("dead")].map(wallet => getPnl({ authorization: KAI }, "?replay=1w&wallet=" + wallet));
    assert.deepEqual(await refused(await taken!, 404, "not_found"), await refused(await unknown!, 404, "not_found"));
  });
});

test("PnL since launch includes outside-venue trades of Blast coins for external wallets, excludes unrelated coins, and gates public reads", { skip }, async () => {
  await withFixture(async ({ admin, getPnl, publicPnl, pnlDown }) => {
    await refused(await getPnl(), 401, "unauthorized");
    await refused(await pnlDown(), 503, "service_unavailable");
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const buy = { ...tradeRow("buy", TRADED, "1000000000000", "300"), digest: "B".repeat(44) };
    const sell = { ...tradeRow("sell", TRADED, "1000000000000", "200"), digest: "S".repeat(44) };
    const outside = { ...tradeRow("buy", ONLY_CLAIM, "1000000000000", "999"), presale_id: null, coin_type: `${hex("dead")}::coin::UNRELATED` };
    await seedChainRead(admin, { activity: [buy, sell, outside] });
    await setBalance(admin, TRADED, "0");
    await seedTradeReceipts(admin);
    const read = async (query = ""): Promise<SocialPnl> => {
      const response = await getPnl({ authorization: NOVA }, query);
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(response.headers.get("cache-control"), PRIVATE);
      assert.deepEqual(validator.validate("pnl-response", body).errors, []);
      return body as SocialPnl;
    };
    await admin.query("UPDATE blast_infra_fixture.presales SET sale_icon_url = $1 WHERE presale_id = $2", ["https://i.blast.test/coin.png", TRADED]);
    // All indexed trades of Blast coins count without a Blast submission record.
    for (const selector of ["period=1w&wallet=" + W.nova, "period=1w&card=portfolio", "period=1w&period=1m", "period=all", "period=1w&estimate=yes"]) {
      await refused(await getPnl({ authorization: NOVA }, "?" + selector), 400, "invalid_parameter");
    }
    const week = await (await getPnl({ authorization: NOVA }, "?period=1w")).json();
    assert.equal(week.total_usd, "-100.00");
    assert.equal(week.daily_usd.length, 8);
    assert.equal(week.capital_usd, "300.00");
    assert.equal("estimate" in week, false);
    const estimated = periodPnlWithEstimateSchema.parse(await (await getPnl({ authorization: NOVA }, "?period=1w&estimate=1")).json());
    assert.deepEqual(estimated.estimate, { total_usd: "-100.00", realized_usd: week.realized_usd, unrealized_change_usd: week.unrealized_change_usd, excluded: [] });
    const outsideVenue = await read();
    assert.deepEqual(outsideVenue.assets.map((asset) => asset.presale_id), [TRADED]);
    assert.deepEqual(outsideVenue.totals, { realized_usd: "-100.00", unrealized_usd: "0.00", total_usd: "-100.00" });
    for (const activity of [buy, sell]) {
      await admin.query(`INSERT INTO social_transactions (tx_id, account_id, kind, digest, idempotency_key, usd_value)
        VALUES (gen_random_uuid(), $1, $2, $3, $3, 9999)`, [FEED_STORY_ACCOUNTS.nova, activity.kind, activity.digest]);
    }
    // A logged quote of $9,999 cannot replace the chain's $300 cost and $200 proceeds.
    await refused(await getPnl({ authorization: NOVA }, "?wallet=" + W.kai), 404, "not_found");
    const wallet = await getPnl({ authorization: NOVA }, "?wallet=" + W.nova);
    assert.equal(wallet.headers.get("cache-control"), PRIVATE);
    assert.deepEqual(await wallet.json(), {
      ...outsideVenue, wallet: W.nova,
      assets: [{ ...outsideVenue.assets[0], invested_usd: "300.00", last_closed_trade: { invested_usd: "300.00", realized_usd: "-100.00", bought: true, prices: [3e-10, 2e-10] } }],
    });
    const portfolioCard = await getPnl({ authorization: NOVA }, "?card=portfolio");
    assert.equal(portfolioCard.headers.get("cache-control"), PRIVATE);
    assert.deepEqual(await portfolioCard.json(), {
      ...outsideVenue, card: "portfolio", assets: [{ ...outsideVenue.assets[0], invested_usd: "300.00" }],
    });
    await refused(await getPnl({ authorization: NOVA }, "?card=portfolio&wallet=" + W.nova), 400, "invalid_parameter");
    const scoped = await read("?account_id=" + FEED_STORY_ACCOUNTS.kai);
    assert.deepEqual(scoped, outsideVenue, "Blast volume records do not alter coin PnL");
    assert.deepEqual(scoped.assets.map((asset) => asset.presale_id), [TRADED]);
    assert.equal(scoped.assets[0].icon_url, "https://i.blast.test/coin.png");
    assert.deepEqual(scoped.totals, { realized_usd: "-100.00", unrealized_usd: "0.00", total_usd: "-100.00" });
    assert.doesNotMatch(JSON.stringify(scoped), new RegExp(W.nova));
    // Nova is a live account, so her portfolio is public (0211).
    const publicResponse = await publicPnl("nova");
    assert.equal(publicResponse.status, 200);
    assert.equal(publicResponse.headers.get("cache-control"), "public, s-maxage=10");
    assert.deepEqual(await publicResponse.json(), scoped);
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL, portfolio_public_since = NULL WHERE account_id = $1", [FEED_STORY_ACCOUNTS.nova]);
    await refused(await publicPnl("nova"), 403, "portfolio_private", "no-store");
    await refused(await publicPnl("nobody"), 404, "not_found", "no-store");
  });
});

test("launch readiness and the checkpoint boundary exclude prelaunch profit from the real PnL route", { skip }, async () => {
  await withFixture(async ({ admin, getPnl }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    await setBalance(admin, TRADED, "0");
    await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint=NULL");
    await refused(await getPnl({ authorization: NOVA }), 503, "service_unavailable");
    await seedChainRead(admin, { activity: [
      { ...tradeRow("buy", TRADED, "1000000000000", "1"), checkpoint: 89999, tx_slot: 0, timestamp_ms: NOW - 3000 },
      { ...tradeRow("sell", TRADED, "1000000000000", "1000"), checkpoint: 90000, tx_slot: 0, timestamp_ms: NOW - 2000 },
      { ...tradeRow("buy", TRADED, "1000000000000", "100"), checkpoint: 90001, tx_slot: 0, timestamp_ms: NOW - 1000 },
      { ...tradeRow("sell", TRADED, "1000000000000", "120"), checkpoint: 90001, tx_slot: 1, timestamp_ms: NOW - 1000 },
    ] });
    await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint=90001");
    await seedTradeReceipts(admin);
    const response = await getPnl({ authorization: NOVA });
    const answer = await response.json() as SocialPnl;
    assert.equal(response.status, 200);
    assert.equal(answer.period, "since_launch");
    assert.deepEqual(answer.totals, { realized_usd: "20.00", unrealized_usd: "0.00", total_usd: "20.00" });
    const source = await admin.query("SELECT count(*)::int AS count FROM blast_infra_fixture.activity");
    assert.equal(source.rows[0].count, 4, "the route preserves excluded source history");
    await admin.query(advanceWatermark(99999));
    const behind = await getPnl({ authorization: NOVA });
    assert.equal(behind.status, 200);
    assert.equal((await behind.json() as SocialPnl).totals.total_usd, null, "never price a wallet ahead of its market evidence");
  });
});

test("curve coin PnL includes pre- and post-graduation trades, with the original launch identity", { skip }, async () => {
  await withFixture(async ({ admin, getPnl, url }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const launch = hex("c001");
    const coin = `${launch}::coin::CURVE`;
    const migratedPool = `cetus:${hex("c002")}`;
    await admin.query(`INSERT INTO coins (coin_type, decimals, launcher, creator, metadata, pool_key, created_checkpoint, created_at_ms)
      VALUES ($1, 9, $2, $2, $3, $4, 900, $5)`,
    [coin, W.nova, JSON.stringify({ name: "Curve coin", symbol: "CURVE" }), migratedPool, NOW - DAY]);
    for (const [key, venue, lifecycle] of [[`blast_curve:${launch}`, "blast_curve", "migrated"], [migratedPool, "cetus", "active"]]) {
      await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
        VALUES ($1, $2, $3, $4, $5, 900, $6)`, [key, venue, coin, USDC, lifecycle, NOW - DAY]);
    }
    await seedChainRead(admin, {
      activity: [
        { ...tradeRow("buy", TRADED, "100000000000", "100"), presale_id: null, coin_type: coin, venue: "blast_curve" },
        { ...tradeRow("sell", TRADED, "40000000000", "80"), presale_id: null, coin_type: coin, venue: "cetus" },
        { ...tradeRow("buy", TRADED, "100000000000", "999"), presale_id: null, coin_type: `${hex("dead")}::coin::OTHER`, venue: "cetus" },
      ],
      coin_balances: [{ coin_type: coin, owner: W.nova, balance: "60000000000", updated_checkpoint: ledgerCheckpoint }],
      prices: [{ coin_type: coin, usd_price: "2", as_of_ms: NOW - 5_000, source: "pool" }],
    });
    await seedTradeReceipts(admin);
    const response = await getPnl({ authorization: NOVA });
    const body = await response.json() as SocialPnl;
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.deepEqual(validator.validate("pnl-response", body).errors, []);
    assert.equal(body.assets.length, 1);
    assert.deepEqual(body.assets[0], {
      presale_id: null, launch_id: launch, coin_type: coin, symbol: "CURVE", icon_url: null,
      tracked_balance: "60000000000", basis_usd: "60.00", realized_usd: "40.00", unrealized_usd: "60.00", total_usd: "100.00",
    });
    assert.deepEqual(body.totals, { realized_usd: "40.00", unrealized_usd: "60.00", total_usd: "100.00" });
    const pool = createRuntimePool(urlAs(url, "blast_web"), POOL, "curve-holdings");
    try {
      const { readWalletHoldings } = await import("@blast/server/modules/social/portfolio/wallet-holdings.ts");
      const holding = (await readWalletHoldings(autocommitReader(pool, "social"), [W.nova])).holdings.find(row => row.coin_type === coin);
      assert.equal(holding?.presale_id, null);
      assert.equal(holding?.launch_id, launch);
      assert.equal(holding?.symbol, "CURVE");
      await admin.query("UPDATE social_accounts SET portfolio_public = true, portfolio_public_since = now(), privacy = 'public' WHERE account_id = $1", [FEED_STORY_ACCOUNTS.nova]);
      const db = autocommitReader(pool, "social");
      const portfolios = await readTraderPortfolios(db, { db, wallets: { async wallets() { return [{ address: W.nova, kind: "external", linked_at_ms: 0 }]; } } }, [FEED_STORY_ACCOUNTS.nova], NOW);
      const portfolio = portfolios.get(FEED_STORY_ACCOUNTS.nova)!;
      assert.equal(portfolio.pnl_usd, body.totals.total_usd, "Home and profile include the same curve PnL");
      assert.equal(portfolio.holdings?.find(row => row.launch_id === launch)?.launch_id, launch);
      assert.equal(portfolio.holdings?.find(row => row.launch_id === launch)?.pnl_usd, "60.00", "holding rows show unrealized PnL; the leaderboard includes realized gains too");
      await admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type = $1", [coin]);
      const missingMark = await (await getPnl({ authorization: NOVA })).json() as SocialPnl;
      assert.deepEqual(missingMark.totals, { realized_usd: "40.00", unrealized_usd: null, total_usd: null });
      const unpriced = await readTraderPortfolios(db, { db, wallets: { async wallets() { return [{ address: W.nova, kind: "external", linked_at_ms: 0 }]; } } }, [FEED_STORY_ACCOUNTS.nova], NOW);
      assert.equal(unpriced.get(FEED_STORY_ACCOUNTS.nova)?.pnl_usd, null, "unpriced curve holdings cannot enter the PnL ranking");
      await seedChainRead(admin, { prices: [{ coin_type: coin, usd_price: "0", as_of_ms: NOW - 5_000, source: "pool" }] });
      const zeroMark = await (await getPnl({ authorization: NOVA })).json() as SocialPnl;
      assert.deepEqual(zeroMark.totals, { realized_usd: "40.00", unrealized_usd: "-60.00", total_usd: "-20.00" });
      const zeroPriced = await readTraderPortfolios(db, { db, wallets: { async wallets() { return [{ address: W.nova, kind: "external", linked_at_ms: 0 }]; } } }, [FEED_STORY_ACCOUNTS.nova], NOW);
      assert.equal(zeroPriced.get(FEED_STORY_ACCOUNTS.nova)?.pnl_usd, "-20.00", "an explicit zero mark remains a known loss");
      for (const [buyVenue, sellVenue] of [["blast_curve", "cetus"], ["cetus", "blast_curve"]]) {
        await admin.query("DELETE FROM blast_infra_fixture.activity");
        const buy = { ...tradeRow("buy", TRADED, "100000000000", "100"), presale_id: null, coin_type: coin, checkpoint: 80000, tx_slot: 0, event_slot: 0, venue: buyVenue };
        const sell = { ...tradeRow("sell", TRADED, "100000000000", "120"), presale_id: null, coin_type: coin, checkpoint: 80000, tx_slot: 0, event_slot: 1, venue: sellVenue };
        await seedChainRead(admin, { activity: [
          buy, sell,
        ] });
        await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type=$1", [coin]);
        await seedTradeReceipts(admin);
        await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_settlements");
        const closed = await (await getPnl({ authorization: NOVA })).json() as SocialPnl;
        assert.equal(closed.totals.realized_usd, "20.00", "the wallet signed both swaps of one transaction: each counts at its own price");
      }
      await admin.query("UPDATE blast_infra_fixture.activity SET event_slot = 4294967295 WHERE kind = 'trade_sell'");
      const incomplete = await (await getPnl({ authorization: NOVA })).json() as SocialPnl;
      assert.equal(incomplete.history_complete, false, "ambiguous mixed routes explicitly invalidate indexed PnL");
      assert.equal(incomplete.totals.total_usd, null);
      const unranked = await readTraderPortfolios(db, { db, wallets: { async wallets() { return [{ address: W.nova, kind: "external", linked_at_ms: 0 }]; } } }, [FEED_STORY_ACCOUNTS.nova], NOW);
      assert.equal(unranked.get(FEED_STORY_ACCOUNTS.nova)?.pnl_usd, null, "incomplete accounts cannot enter the PnL ranking");
    } finally {
      await pool.end();
    }
  });
});

test("PnL history readiness only rejects unordered opposite-side trades of the same coin", { skip }, async () => {
  await withFixture(async ({ admin }) => {
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const mixes = [
      ["buy", "buy", "same", true],
      ["sell", "sell", "same", true],
      ["buy", "sell", "different", true],
      ["buy", "sell", "same", false],
      ["sell", "buy", "same", false],
    ] as const;
    const activity = mixes.flatMap(([native, outside, coin], txSlot) => [
      { ...tradeRow(native, TRADED, "100", "100"), checkpoint: 90000, tx_slot: txSlot, event_slot: 0 },
      { ...tradeRow(outside, TRADED, "100", "100"), checkpoint: 90000, tx_slot: txSlot, event_slot: 4294967295,
        coin_type: coin === "same" ? coinOf(TRADED) : `${hex("dead")}::coin::OTHER` },
    ]);
    await seedChainRead(admin, { activity });
    const { rows } = await admin.query<{ accounting_complete: boolean }>(
      "SELECT accounting_complete FROM chain_read_v1.blast_pnl_activity WHERE event_slot = 4294967295 ORDER BY tx_slot",
    );
    assert.deepEqual(rows.map(row => row.accounting_complete), mixes.map(mix => mix[3]));
  });
});

test("embedded Privy wallets include indexed activity since creation without Blast transaction logs", { skip }, async () => {
  await withFixture(async ({ admin, getPnl }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    // Provider-resolved embedded origin, independent of how this request authenticated.
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ('did:privy:feed-story-nova', $1)", [W.nova]);
    await seedChainRead(admin, { activity: [tradeRow("buy", TRADED, "1000000000000", "300"), tradeRow("sell", TRADED, "1000000000000", "500")] });
    await setBalance(admin, TRADED, "0");
    await seedTradeReceipts(admin);
    const response = await getPnl({ authorization: NOVA });
    assert.equal(response.status, 200);
    const body = await response.json() as SocialPnl;
    assert.deepEqual(body.totals, { realized_usd: "200.00", unrealized_usd: "0.00", total_usd: "200.00" });
  });
});

test("unpriced core coins precede other unpriced holdings and zero balances are not listed", { skip }, async () => {
  await withFixture(async ({ admin, getCoins }) => {
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE owner = ANY($1::text[])", [[W.kai, KAI_SECOND_WALLET]]);
    const brook = coreCoin(listedType("BROOK"))!;
    const other = `${hex("1")}::coin::TIE`;
    for (const [type, symbol] of [[brook.coinType, "BROOK"], [other, "TIE"]]) {
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,name,symbol,decimals) VALUES ($1,$2,$2,9)", [type, symbol]);
      await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,1000000000,80001)", [type, W.kai]);
    }
    for (const query of ["", "?hide_small=true"]) {
      const page = await (await getCoins({ authorization: KAI }, query)).json();
      assert.deepEqual(page.coins.map((coin: { symbol: string }) => coin.symbol), ["BROOK", "TIE"]);
      assert.ok(page.coins.every((coin: { value_usd: string | null; value_usd_exact: string | null }) => coin.value_usd === null && coin.value_usd_exact === null));
    }
  });
});

test("batched receipt accounting reads the leaderboard's ledgers and gives each account the rows its own read returns", { skip }, async () => {
  await withFixture(async ({ admin, url }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    // Kai's two wallets and Nova's one, interleaved in time, plus a hidden
    // sale's row (counted, never a basis) and a wallet nobody on the page owns.
    await seedChainRead(admin, { activity: [
      { ...tradeRow("buy", TRADED, "1000000000000", "100"), actor: W.kai, tx_sender: W.kai },
      { ...tradeRow("buy", TRADED, "2000000000000", "200"), actor: KAI_SECOND_WALLET, tx_sender: KAI_SECOND_WALLET },
      { ...tradeRow("buy", HIDDEN, "3000000000000", "300"), actor: W.kai, tx_sender: W.kai },
      { ...tradeRow("sell", TRADED, "500000000000", "80"), actor: W.kai, tx_sender: W.kai },
      tradeRow("buy", ONLY_CLAIM, "1000000000000", "50"),
      { ...tradeRow("buy", TRADED, "9000000000000", "900"), actor: W.anon, tx_sender: W.anon },
    ] });
    await seedTradeReceipts(admin);
    // The leaderboard reads the group on the replica; the profile reads one
    // account on the primary. Both must see the same rows.
    const replica = createRuntimePool(urlAs(url, "blast_replica"), POOL, "ledger-batch-replica");
    const pool = createRuntimePool(urlAs(url, "blast_web"), POOL, "ledger-batch-web");
    try {
      const db = autocommitReader(pool, "social");
      const { readPnlLedger, readPnlLedgers } = await import("@blast/server/modules/social/portfolio/pnl-ledger.ts");
      const owners = new Map([
        [FEED_STORY_ACCOUNTS.kai, [W.kai, KAI_SECOND_WALLET]],
        [FEED_STORY_ACCOUNTS.nova, [W.nova]],
        [FEED_STORY_ACCOUNTS.ghost, []],
      ]);
      const { readWalletHoldings, readWalletHoldingsBatch } = await import("@blast/server/modules/social/portfolio/wallet-holdings.ts");
      const reader = autocommitReader(replica, "social");
      const together = await readPnlLedgers(reader, owners, await readWalletHoldingsBatch(reader, owners));
      for (const [id, wallets] of owners) {
        assert.deepEqual(together.get(id), await readPnlLedger(db, wallets, await readWalletHoldings(db, wallets)), `${id} reads the same ledger alone as in the group`);
      }
      assert.deepEqual(together.get(FEED_STORY_ACCOUNTS.kai)!.rows.map((row) => [row.actor, row.kind, row.usd_value]),
        [[W.kai, "trade_buy", "100"], [KAI_SECOND_WALLET, "trade_buy", "200"], [W.kai, "trade_sell", "80"]],
        "both wallets, in chain order, with the hidden sale's row dropped after it was counted");
      assert.equal(together.get(FEED_STORY_ACCOUNTS.nova)!.rows.length, 1, "another account's rows never leak in");
      assert.deepEqual(together.get(FEED_STORY_ACCOUNTS.ghost), { rows: [], truncated: false, heldAssets: [] });
    } finally {
      await Promise.all([pool.end(), replica.end()]);
    }
  });
});

test("history pages equal-time events across linked wallets without leaking another trader or changing scope", { skip }, async () => {
  await withFixture(async ({ admin, getHistory }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const curve = coinOf(hex("fa1"));
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      VALUES ($1,'blast_curve',$2,$3,'migrated',900,$4)`, ["blast_curve:" + hex("fa1"), curve, USDC, NOW - DAY]);
    const activity = Array.from({ length: 99 }, (_, index) => {
      const actor = index % 2 ? W.kai : KAI_SECOND_WALLET;
      return { ...tradeRow("buy", TRADED, "1000000000", "100"), actor, tx_sender: actor, timestamp_ms: NOW - 1000 };
    });
    const commit = { ...commitRow(TRADED, "2000000", "2"), actor: W.kai, timestamp_ms: NOW - 2000 };
    const claim = { ...claimRow(TRADED, "100", "123"), actor: W.kai, timestamp_ms: NOW - 1500 };
    const graduated = { ...tradeRow("sell", TRADED, "10", "20"), actor: W.kai, timestamp_ms: NOW - 3000, presale_id: null, coin_type: curve };
    await seedChainRead(admin, { activity: [
      ...activity, commit, claim, graduated, tradeRow("sell", TRADED, "1000000000", "100"),
      { ...tradeRow("sell", HIDDEN, "10", "20"), actor: W.kai },
    ] });
    const read = async (query = "") => {
      const result = await getHistory({ authorization: KAI }, query);
      const body = await result.json();
      assert.equal(result.status, 200, JSON.stringify(body));
      return body;
    };
    assert.deepEqual((await read()).events, []);
    await admin.query(advanceWatermark(ledgerCheckpoint));
    const market = await read();
    assert.equal(market.events.length, 100);
    assert.equal(market.events[0].settlement, "gross");
    assert.equal(market.next, null);
    assert.equal(market.events[99].decimals, null);
    await admin.query(advanceWatermark(claim.checkpoint, 0, "presale"));
    const first = await read();
    assert.equal(first.events[99].kind, "presale_claim");
    assert.equal(first.events[99].refund_atoms, "123");
    assert.equal(first.events.length, 100);
    // A later-indexed event with an earlier timestamp must not slip into a running export.
    await seedChainRead(admin, { activity: [
      { ...tradeRow("buy", TRADED, "1000000000", "100"), actor: W.kai, tx_sender: W.kai, timestamp_ms: NOW - 2000 },
    ] });
    await admin.query(advanceWatermark(ledgerCheckpoint));
    // A gross fee on the last row of the previous revision must never precede a corrected purchase.
    const oldScope = createHash("sha256").update([W.kai, KAI_SECOND_WALLET].sort().join(",")).digest("hex").slice(0, 32);
    const stale = "?before=" + encodeURIComponent(oldScope + first.next.slice(32));
    await refused(await getHistory({ authorization: KAI }, stale), 400, "invalid_parameter");
    const cursor = "?before=" + encodeURIComponent(first.next);
    const last = await read(cursor);
    assert.equal(last.events.length, 2);
    assert.equal(last.events[0].kind, "presale_commit");
    assert.equal(last.events[1].coin_type, curve);
    assert.equal(last.events[1].decimals, null);
    assert.equal(last.events[1].symbol, curve.split("::")[2]);
    // Metadata may arrive after graduation. Enrich the same page without changing eligibility or paging.
    await admin.query(`INSERT INTO coins (coin_type, decimals, launcher, creator, metadata, pool_key, created_checkpoint, created_at_ms)
      VALUES ($1, 9, $2, $2, $3, $4, 900, $5)`,
    [curve, W.nova, JSON.stringify({ name: "Graduated curve", symbol: "LATE" }), "blast_curve:" + hex("fa1"), NOW - DAY]);
    const enriched = await read(cursor);
    assert.deepEqual(enriched.events, [last.events[0], { ...last.events[1], symbol: "LATE", decimals: 9 }]);
    assert.equal(last.next, null);
    const events = [...first.events, ...last.events];
    assert.equal(new Set(events.map((event) => event.id)).size, 102);
    assert.deepEqual(new Set(events.map((event) => event.wallet)), new Set([W.kai, KAI_SECOND_WALLET]));
    await refused(await getHistory({ authorization: KAI }, cursor + "&wallet=" + W.kai), 400, "invalid_parameter");
    await refused(await getHistory({ authorization: KAI }, "?wallet=" + W.nova), 404, "not_found");
  });
});

test("history includes both directions between linked wallets and paid rewards, with ambiguous movements excluded", { skip }, async () => {
  await withFixture(async ({ admin, getHistory }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    await admin.query(advanceWatermark(100000));
    await admin.query(advanceWatermark(70000, 0, "presale"));
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_coverage VALUES ($1,80000,80002)", [coinOf(TRADED)]);
    await admin.query(`INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES
      ($1,$3,80001,1,$4,'Move',$2,0,500,false), ($2,$3,80001,1,$4,'Move',$1,500,0,false),
      ($1,$3,80002,1,$4,'Unknown',NULL,0,100,true)`, [W.kai, KAI_SECOND_WALLET, coinOf(TRADED), NOW]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults (vault_id,meme_type,venue_type,pool_id,quote_type,created_checkpoint)
      VALUES ('vault',$1,'cetus','pool',$2,1)`, [coinOf(TRADED), USDC]);
    await admin.query("INSERT INTO blast_infra_fixture.vault_rounds VALUES ('round','vault',1)");
    await admin.query(`INSERT INTO blast_infra_fixture.vault_reward_payouts VALUES
      ('round',1,'vault',$1,5,700,80003,1,1,$2,'Paid',NULL)`, [W.kai, NOW + 1]);
    const page = await (await getHistory({ authorization: KAI })).json();
    assert.equal(page.transfers_through, "80002");
    assert.equal(page.events[1].transfers_from, "80000");
    assert.deepEqual(page.events.map((row: { kind: string }) => row.kind).sort(), ["reward_paid", "transfer_in", "transfer_out"]);
    assert.equal(page.events[0].quote_atoms, "700");
    assert.equal(page.events[1].coin_atoms, "500");
    assert.equal(page.events[1].usd_value, null);
    assert.equal(page.events[1].counterparty, page.events[2].wallet);
    await admin.query(advanceWatermark(80002));
    await admin.query(advanceWatermark(100000, 0, "presale"));
    const behind = await (await getHistory({ authorization: KAI })).json();
    assert.equal(behind.events.length, 2);
    const sale = { ...tradeRow("sell", TRADED, "1000000000", "100"), actor: W.kai, tx_sender: W.kai };
    await seedChainRead(admin, { activity: [sale] });
    await seedTradeReceipts(admin);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_settlements SET quote_amount=99000000, usd_value=99");
    const walletPage = await (await getHistory({ authorization: KAI })).json();
    const trade = walletPage.events.find((event: { kind: string }) => event.kind === "trade_sell");
    assert.equal(trade.settlement, "wallet");
    assert.equal(trade.quote_atoms, "99000000");
    assert.equal(trade.usd_value, "99");
  });
});

test("History and PnL use the proven net purchase, exclude only its fee and preserve a separate sale", { skip }, async () => {
  await withFixture(async ({ admin, getHistory, getPnl }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const buy = { ...tradeRow("buy", TRADED, "1000000000000", "300"), tx_slot: 1 };
    const fee = { ...buy, event_slot: 4294967295, part: 1, kind: "trade_sell", coin_amount: "20000000000", usd_value: null };
    const sale = { ...tradeRow("sell", TRADED, "980000000000", "500"), tx_slot: 2 };
    await seedChainRead(admin, { activity: [buy, fee, sale] });
    await setBalance(admin, TRADED, "0");
    await seedTradeReceipts(admin);
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_settlements WHERE checkpoint=$1", [buy.checkpoint]);
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_movements WHERE checkpoint=$1 AND sent>0", [buy.checkpoint]);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=980000000000, custody_ambiguous=true WHERE checkpoint=$1", [buy.checkpoint]);
    const history = async () => (await (await getHistory({ authorization: NOVA })).json()).events;
    const total = async () => (await (await getPnl({ authorization: NOVA })).json() as SocialPnl).totals.total_usd;
    // The 2% the buy sent on is no sale, and the profit waits for the proven purchase.
    assert.equal((await history()).length, 2);
    assert.equal(await total(), null);
    await admin.query(`INSERT INTO blast_infra_fixture.pnl_buy_evidence
      SELECT checkpoint,tx_slot,event_slot,part,actor,coin_type,'other',980000000000,quote_type,310000000,310,1
      FROM blast_infra_fixture.activity WHERE kind='trade_buy'`);
    assert.equal((await history()).length, 2);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.pnl_buy_evidence SET digest=$1", [buy.digest]);
    const events = await history();
    assert.deepEqual(events.map((e: { kind: string }) => e.kind), ["trade_sell", "trade_buy"]);
    assert.equal(events[0].digest, sale.digest);
    assert.equal(events[1].coin_atoms, "980000000000");
    assert.equal(events[1].quote_atoms, "310000000");
    assert.equal(events[1].usd_value, "310");
    assert.equal(events[1].settlement, "wallet");
    assert.equal(await total(), "190.00");
    assert.equal((await (await getPnl({ authorization: NOVA }, "?period=1w")).json()).total_usd, "190.00");
    // The wallet withdrew more than it sold and received the remainder as change: the sale it signed counts
    // at the swap's $500 until the exact proceeds are proven.
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_settlements WHERE checkpoint=$1", [sale.checkpoint]);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=20,sent=sent+20,custody_ambiguous=true WHERE checkpoint=$1", [sale.checkpoint]);
    assert.equal(await total(), "190.00");
    await admin.query(`INSERT INTO blast_infra_fixture.pnl_historical_fills
      SELECT checkpoint,tx_slot,event_slot,part,actor,coin_type,digest,coin_amount,quote_type,490000000,490,NULL,kind
      FROM blast_infra_fixture.activity WHERE kind='trade_sell' AND checkpoint=$1`, [sale.checkpoint]);
    const [exit] = await history();
    assert.equal(exit.settlement, "wallet");
    assert.equal(exit.quote_atoms, "490000000");
    assert.equal(exit.usd_value, "490");
    assert.equal(await total(), "180.00");
    assert.equal((await (await getPnl({ authorization: NOVA }, "?period=1w")).json()).total_usd, "180.00");
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=19 WHERE checkpoint=$1", [sale.checkpoint]);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=20 WHERE checkpoint=$1", [sale.checkpoint]);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=1 WHERE checkpoint=$1", [buy.checkpoint]);
    assert.equal(await total(), null);
  });
});

test("PnL values a signed trade at its own quote stamp when wallet evidence has no price, on the curve and off it", { skip }, async () => {
  await withFixture(async ({ admin, getHistory, getPnl }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const buy = { ...tradeRow("buy", TRADED, "1000000000000", "300"), tx_slot: 1, venue: "blast_curve" };
    const sale = { ...tradeRow("sell", TRADED, "1000000000000", "500"), tx_slot: 2, venue: "blast_curve" };
    await seedChainRead(admin, { activity: [buy, sale] });
    await setBalance(admin, TRADED, "0");
    await seedTradeReceipts(admin);
    const total = async () => (await (await getPnl({ authorization: NOVA })).json() as SocialPnl).totals.total_usd;
    assert.equal(await total(), "200.00");
    // Routed through another coin: the wallet paid SUI, so no settlement proves the curve's quote leg.
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_settlements WHERE checkpoint=$1", [buy.checkpoint]);
    assert.equal(await total(), "200.00");
    // A delivery the wallet did not sign (an opening delivery, a vault execution) is not its own trade.
    await admin.query("UPDATE blast_infra_fixture.activity SET tx_sender=$2 WHERE checkpoint=$1", [buy.checkpoint, W.kai]);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.activity SET tx_sender=actor WHERE checkpoint=$1", [buy.checkpoint]);
    // A routed transaction's movements are unproven custody to the indexer. The wallet's change
    // still proves the signed curve trade when it equals that trade exactly, and only then.
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET custody_ambiguous=true WHERE checkpoint=$1", [buy.checkpoint]);
    assert.equal(await total(), "200.00");
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=received+1 WHERE checkpoint=$1", [buy.checkpoint]);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=received-1 WHERE checkpoint=$1", [buy.checkpoint]);
    await admin.query("UPDATE blast_infra_fixture.activity SET tx_sender=$2 WHERE checkpoint=$1", [buy.checkpoint, W.kai]);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.activity SET tx_sender=actor WHERE checkpoint=$1", [buy.checkpoint]);
    // Settled in a pool-priced quote: the settlement has no oracle value, so the stamp prices its amount.
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_settlements SET usd_value=NULL, quote_amount=250000000 WHERE checkpoint=$1", [sale.checkpoint]);
    assert.equal(await total(), "-50.00");
    assert.equal((await (await getPnl({ authorization: NOVA }, "?period=1w")).json()).total_usd, "-50.00");
    const exit = (await (await getHistory({ authorization: NOVA })).json()).events.find((e: { kind: string }) => e.kind === "trade_sell");
    assert.deepEqual([exit.settlement, exit.quote_atoms, exit.usd_value], ["wallet", "250000000", "249.999999500000001"], "History shows the value PnL counts");
    // A settlement in another coin cannot borrow this quote's stamp.
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_settlements SET quote_type=$2 WHERE checkpoint=$1", [sale.checkpoint, SUI]);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_settlements SET quote_type=$2 WHERE checkpoint=$1", [sale.checkpoint, USDC]);
    assert.equal(await total(), "-50.00");
    // Off the curve too, the buy it signed costs the swap's price.
    await admin.query("UPDATE blast_infra_fixture.activity SET venue='cetus' WHERE checkpoint=$1", [buy.checkpoint]);
    assert.equal(await total(), "-50.00");
  });
});

test("A signed vault position stays on the tape but out of wallet PnL and History, including its exact mirror", { skip }, async () => {
  await withFixture(async ({ admin, getHistory, getPnl }) => {
    await seedBasis(admin);
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type IN (SELECT sale_token FROM blast_infra_fixture.presales)");
    await admin.query("DELETE FROM blast_infra_fixture.activity");
    const buy = { ...tradeRow("buy", TRADED, "100", "300"), tx_slot: 1 };
    const sell = { ...tradeRow("sell", TRADED, "100", "500"), tx_slot: 2 };
    await seedChainRead(admin, { activity: [buy, sell] });
    await setBalance(admin, TRADED, "0");
    await seedTradeReceipts(admin);

    const coin = coinOf(TRADED);
    const quote = "0x" + "2".padStart(64, "0") + "::sui::SUI";
    const curve = "0x9c2cef371c0e80648136f7ae65378ac9476e3fdb860538d00290e6e4f975b192::events";
    const vault = "0x844091722d1b6f1e0a782e64a884b50fca7bc418cdc4e377e479ab149495e843::vault";
    const strategy = Buffer.from("Ud235c76addfe5f5500812bc82dd24d0f6a36db13f819b561e188e7090816d0c7::blast::BlastWitnessJ" + quote.slice(2));
    const id = Buffer.alloc(32, 1);
    const launch = Buffer.alloc(32, 2);
    const event = (eventType: string, ...parts: Buffer[]) => ({ eventType, bcs: Buffer.concat(parts).toString("base64") });
    const u64 = (value: number) => {
      const bytes = Buffer.alloc(8);
      bytes.writeBigUInt64LE(BigInt(value));
      return bytes;
    };
    for (const [name, slot, payment] of [
      ["PositionSold", 0, quote], ["PositionReduced", 0, quote], ["PositionOpened", 0, quote], ["PositionOpened", 1, USDC],
    ] as const) {
      const open = name === "PositionOpened";
      const native = { ...tradeRow(open ? "buy" : "sell", TRADED, "21", "10"), venue: "blast_curve", quote_type: payment, tx_slot: 1, event_slot: slot };
      const mirror = { ...native, event_slot: 4294967295, part: 1, venue: "other", kind: open ? "trade_sell" : "trade_buy" };
      await seedChainRead(admin, { activity: [native, mirror] });
      const events = [
        ...(slot ? [event("0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::SwapEvent")] : []),
        open
          ? event(curve + "::Bought<" + coin + "," + native.quote_type + ">", launch, u64(10000001), u64(23), u64(21), u64(0), u64(2), Buffer.alloc(40))
          : event(curve + "::Sold<" + coin + "," + native.quote_type + ">", launch, u64(21), u64(0), u64(10000001), Buffer.alloc(48)),
        event(vault + "::" + name + "<" + coin + ">", id, strategy, launch, u64(open ? 1 : 10000001), Buffer.alloc(name === "PositionReduced" ? 16 : 0)),
      ];
      if (open) events.push(event(vault + "::Filled<" + coin + ">", id, Buffer.alloc(8), launch, Buffer.alloc(32), u64(10000001), u64(21), Buffer.alloc(16), strategy, Buffer.alloc(40)));
      await admin.query(`INSERT INTO checkpoint_journal
        SELECT $1, network, $2, NULL, epoch, timestamp_ms, 1, 1, payload, payload_hash FROM checkpoint_journal LIMIT 1`,
      [native.checkpoint, native.digest]);
      await admin.query("INSERT INTO blast_infra_fixture.transaction_evidence VALUES ($1,$2,$3,$4,true,$5)",
        [native.digest, native.checkpoint, native.timestamp_ms, W.nova, JSON.stringify(events)]);
    }
    const history = async () => (await (await getHistory({ authorization: NOVA })).json()).events;
    const total = async () => (await (await getPnl({ authorization: NOVA })).json() as SocialPnl).totals.total_usd;
    assert.deepEqual((await history()).map((e: { digest: string }) => e.digest), [sell.digest, buy.digest]);
    assert.equal(await total(), "200.00");
    assert.equal((await (await getPnl({ authorization: NOVA }, "?period=1w")).json()).total_usd, "200.00");
    assert.equal((await admin.query("SELECT * FROM chain_read_v1.activity")).rowCount, 10);
    await admin.query("UPDATE blast_infra_fixture.activity SET coin_amount=22 WHERE part=1");
    assert.equal((await history()).length, 6);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.activity SET coin_amount=21 WHERE part=1");
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_coverage");
    assert.equal((await history()).length, 10);
    await seedTradeReceipts(admin);
    assert.equal((await history()).length, 10);
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_movements WHERE checkpoint>$1", [sell.checkpoint]);
    assert.equal((await history()).length, 10);
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_settlements WHERE checkpoint>$1", [sell.checkpoint]);
    assert.equal((await history()).length, 2);
    // A fill that reports the gross amount instead of the received tokens proves neither leg.
    await admin.query(`UPDATE blast_infra_fixture.transaction_evidence SET events=jsonb_set(events,'{-1,bcs}',
      to_jsonb(encode(set_byte(decode(events->-1->>'bcs','base64'),112,23),'base64')))
      WHERE checkpoint>$1 AND events->-1->>'eventType' LIKE '%::Filled<%'`, [sell.checkpoint]);
    assert.equal((await history()).length, 6);
    assert.equal(await total(), null);
    await admin.query("UPDATE blast_infra_fixture.transaction_evidence SET events=replace(events::text,'0x84409172','0x00000000')::jsonb WHERE checkpoint>$1", [sell.checkpoint]);
    assert.equal((await history()).length, 10);
    assert.equal(await total(), null);
  });
});
