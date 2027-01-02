import type { MarketSnapshot } from "./market-batch.ts";
import { exactPool, marketPools } from "@blast/server/config/exact-pool.ts";
import { isTradingVisible } from "@blast/core/lib/social-flag.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { Pool } from "pg";

import { PUBLIC_READ_OPTIONS } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { createRedisConnection } from "@blast/core/lib/redis.ts";
import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { seedChainRead, type ChainActivityRow, type ChainPresaleRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { advanceWatermark, createAccountPnlRank, dropAccountPnlRank, seedAccountPnlRank, seedTradeReceipts, urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { autocommitReader, withTransaction, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PresaleTerms, PresaleTermsReader } from "@blast/core/modules/presale/terms/index.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialConfigReader } from "@blast/core/modules/social/config/reader.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import {
  HOME_PAGE_DEFAULT,
  withHomeDiscoverDetails,
  HOME_THREAD_PAGE,
  type HomeCoin,
  type HomeCoinsByIds,
  type HomeCoinsPage,
  type HomeDiscussionPage,
  type HomeFollowingResponse,
  type HomeThreadPage,
  type HomeTradersPage,
  HOME_WINDOWS,
  type HomeWindow,
} from "@blast/core/modules/social/contracts/home.ts";
import type { HomeTraderResults, TraderCoinSales } from "@blast/core/modules/social/contracts/trader-results.ts";
import { homeCoinsPageReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { APP_HOME_COLUMN_ROWS, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoinMarket, HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { coreCoin, ecosystemListCoins, indexedPoolCoin, listedMeme, trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { HOUR_COUNT_STATEMENT_TIMEOUT_MS, readCoinFacts, type HomeDiscoverBase, type HomeReadContext } from "@blast/server/modules/social/home/coins.ts";
import { promotionEligibility } from "@blast/server/modules/social/promotions/eligibility.ts";
import { compareDecimal } from "@blast/core/modules/social/items/decimal.ts";
import { homeRankSnapshotKey, homeRankSnapshotSchema } from "@blast/core/modules/social/contracts/home-rank.ts";
import { boundedTransactionRead } from "./bounded-read.ts";
import { createHomeRankPublisher } from "./rank-publisher.ts";
import { readHomeXIds } from "../outside-data/x-ids.ts";
import { X_IDS_SQL, creatorLineOf, readAppHomeCreators, readAppHomeMadeFor, readMadeForCounts } from "./creator-facts.ts";
import { readDiscoverRankSource, readDiscoverShadow, encodeDiscoverShadow } from "./discover-shadow.ts";
import { HOME_CLOSEST_CURVES, priceOnlyCoinSource } from "@blast/server/modules/social/home/sources.ts";
import { createSocialHomeRoutes, type SocialHomeRouteDependencies } from "@blast/server/modules/social/home/route.ts";
import { BudgetLapsed, optionalSource } from "@blast/server/modules/social/optional-source.ts";
import { readWalletCallsign } from "@blast/server/modules/social/portfolio/wallet-page-route.ts";
import { WEEK_TRADERS_TTL_MS, type WeekProfits } from "@blast/server/modules/social/home/week-traders.ts";
import { WEEK_TRADERS_PATH, weekTradersSchema, type WeekTraders } from "@blast/core/modules/social/contracts/week-traders.ts";
import { readHomeTraders, readInfraProTraders, type TraderPortfolioRead } from "@blast/server/modules/social/home/traders.ts";
import { createTraderPnlRefresher, TRADER_PNL_PRICE_MS, readInfraProfitableTraders, readProfitableTraders, resetTraderRankingReadiness, type ListedTrader, type TraderPnlDependencies, type TraderPnlRefresher } from "@blast/server/modules/social/home/trader-pnl.ts";
import type { TraderSales } from "@blast/server/modules/social/home/trader-sales.ts";
import { ACCOUNT_PNL_RANK_PARTIAL_MS, ACCOUNT_PNL_RANK_PROBE_MS, boardInfraFallback, resetAccountPnlRankProbe } from "@blast/server/modules/social/home/account-pnl-rank.ts";
import { sum } from "@blast/server/modules/social/portfolio/pnl.ts";
import { readPrices } from "@blast/server/modules/social/prices/route.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { createPublicPresaleReader } from "@blast/server/modules/social/presales/public-reads.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";

/** The statement timeout each bounded read ran under (the optional hour count's), and the reads it ran. */
const boundedTimeouts: string[] = [];
const boundedReads = { count: 0 };
const boundedStarts: boolean[] = [];
const realBoundedReadFor = (pool: Pool) => boundedTransactionRead(() => pool, "test.home.bounded_read");

/**
 * The coin-centred Home over a disposable database with the fixture
 * `chain_read_v1`: one story holds a coin with every kind of participant
 * (an account with two wallets that buys and sells, a seller, a widely
 * followed buyer, a private account, a wallet named too late, an anonymous
 * wallet with a split event, a row past the window, one in the future and one
 * past the watermark), a coin one account trades four times, a quiet coin, a
 * crowd of 23 wallets, an open presale, an Aftermath sale without a pool, and
 * the two hidden sales (T-043's excluded sale; a sale without metadata). The
 * public routes read as `blast_replica`; the Following route as `blast_web`
 * through the kit, as in production. Every answer is checked against its
 * published schema.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-home-app";
const PEPPER = "social-home-fixture-pepper-0123456789abcdef";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const validator = createSocialValidator();
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 8, statementTimeoutMs: 10_000 };
const PUBLIC = "public, s-maxage=10, stale-while-revalidate=20";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const QUOTE = `${hex("dba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7")}::usdc::USDC`;
const SUI = `${hex("2")}::sui::SUI`;
const P = { orbit: hex("0b17"), eman: hex("e3a4"), quiet: hex("c01e7"), crowd: hex("c204d"), halo: hex("4a10"), after: hex("af7e"), excluded: hex("e2"), incomplete: hex("e1") } as const;
const coinOf = (id: string, symbol: string) => `${id}::coin::${symbol}`;
const W = {
  mayaA: hex("aa01"), mayaB: hex("aa02"), leo: hex("aa03"), jules: hex("aa04"), priv: hex("aa05"), late: hex("aa06"), anon: hex("bb01"),
  satoshi: hex("aa07"), cy: hex("aa08"), ben: hex("aa09"), solo: hex("aa10"),
} as const;
const A = { maya: uuid(1), leo: uuid(2), jules: uuid(3), priv: uuid(4), late: uuid(5), satoshi: uuid(6), cy: uuid(7), ben: uuid(8), solo: uuid(9) } as const;
const did = (callsign: string) => `did:privy:home-${callsign}`;

function bearer(subject: string): string {
  const now = Math.floor(Date.now() / 1_000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: now + 3_600, iat: now - 60, iss: "privy.io", sid: "s-1", sub: subject });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `Bearer ${header}.${payload}.${signature.toString("base64url")}`;
}

function presale(id: string, symbol: string, lifecycle: ChainPresaleRow["lifecycle"], row: Partial<ChainPresaleRow>): ChainPresaleRow {
  return {
    presale_id: id, sale_token: coinOf(id, symbol), quote_type: QUOTE, sale_symbol: symbol, sale_name: `Sale ${symbol}`,
    sale_icon_url: `https://cdn.blast.fun/${symbol}.png`, sale_decimals: 9, quote_symbol: "USDC", quote_decimals: 6, lifecycle,
    start_ms: 0, end_ms: 0, raise_target: "100000000000", min_commitment: "10000000", wallet_cap: null, total_commitments: "100000000000",
    participants: 0, venue: "cetus", pool_id: hex("9001"), updated_checkpoint: 1, ...row,
  };
}

let checkpoint = 50_000;
function activity(kind: string, actor: string, sale: { id: string; symbol: string } | null, at: number, row: Partial<ChainActivityRow> = {}): ChainActivityRow {
  checkpoint += 1;
  const trade = kind.startsWith("trade");
  return {
    checkpoint, tx_slot: 0, event_slot: 0, part: 0, timestamp_ms: at, digest: `Hm${checkpoint}`.padEnd(44, "3"), kind,
    product: trade ? "market" : "presale", actor, tx_sender: actor,
    presale_id: trade ? null : sale?.id ?? null, coin_type: sale ? coinOf(sale.id, sale.symbol) : null,
    quote_type: QUOTE, quote_amount: "0", coin_amount: null, quote_refund: null, usd_value: null, usd_price_as_of_ms: null, venue: trade ? "cetus" : null,
    participants_after: null, total_commitments_after: null, ...row,
  };
}
const ORBIT = { id: P.orbit, symbol: "ORBIT" };
const EMAN = { id: P.eman, symbol: "EMAN" };
const QUIET = { id: P.quiet, symbol: "QUIET" };
const CROWD = { id: P.crowd, symbol: "CROWD" };
const HALO = { id: P.halo, symbol: "HALO" };
const buy = (actor: string, sale: { id: string; symbol: string }, dollars: number, at: number, row: Partial<ChainActivityRow> = {}) =>
  activity("trade_buy", actor, sale, at, { quote_amount: String(Math.round(dollars * 1e6)), usd_value: dollars.toFixed(2), coin_amount: String(Math.round(dollars * 20) * 1e9), ...row });
const sell = (actor: string, sale: { id: string; symbol: string }, dollars: number, at: number, row: Partial<ChainActivityRow> = {}) =>
  activity("trade_sell", actor, sale, at, { quote_amount: String(Math.round(dollars * 1e6)), usd_value: dollars.toFixed(2), coin_amount: String(Math.round(dollars * 20) * 1e9), ...row });
const commit = (actor: string, sale: { id: string; symbol: string }, dollars: number, at: number) =>
  activity("presale_commit", actor, sale, at, { quote_amount: String(Math.round(dollars * 1e6)), usd_value: dollars.toFixed(2) });

const terms: PresaleTermsReader = (presaleId) => optionalSource("presale_terms", async () => {
  if (presaleId === P.orbit) return { presaleId, supply: { total: "1000000000000000" }, burnable: false } as unknown as PresaleTerms;
  if (presaleId === P.eman) throw new Error("projection down");
  return null;
}, null);

type Fixture = Readonly<{
  admin: Pool;
  now: number;
  replica: ReadableDatabase;
  replicaPool: Pool;
  discover(query?: string, options?: Readonly<{ trades?: boolean; headers?: Record<string, string> }>): Promise<Response>;
  appHome(query?: string, options?: Readonly<{ trades?: boolean }>): Promise<Response>;
  /** The app Home as the lanes publisher reads it. */
  publishedHome(window: HomeWindow): Promise<AppHome>;
  appHomeInstance(database: () => ReadableDatabase, buildReads?: number): (query: string) => Promise<Response>;
  coins(query: string, options?: Readonly<{ trades?: boolean }>): Promise<Response>;
  thread(query: string): Promise<Response>;
  market(query: string): Promise<Response>;
  holders(query: string): Promise<Response>;
  discussion(query: string): Promise<Response>;
  marketBoard(query: string): Promise<Response>;
  traders(query?: string, options?: Readonly<{ trades?: boolean }>): Promise<Response>;
  /** The traders route with `BLAST_HOME_TRADERS_INFRA_RANK` on. */
  weekTraders: (authorization?: string) => Promise<Response>;
  tradersInfra(query?: string): Promise<Response>;
  /** The primary as the API reads it (`blast_web`). */
  web: ReadableDatabase;
  /** The leaderboard's refresher over the fixture's databases, as the leased API process runs it. */
  traderPnl(now: () => number, rows?: TraderPnlDependencies["rows"]): TraderPnlRefresher;
  following(callsign: string | null, body: unknown, query?: string): Promise<Response>;
  ids: Readonly<{ mayaBuy1: string; leoSell: string; cyQuietBuy: string }>;
  discoverInstance(overrides: Partial<SocialHomeRouteDependencies>): Fixture["discover"];
  /** Empties this process's caches, as another API process starts: the fleet-wide tier stays. */
  forget(): void;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>, options: Readonly<{
  elapsedMs?: () => number;
  nowMs?: number;
  cached?: boolean;
  trackedPoolMarket?: (now: number) => ReturnType<NonNullable<SocialHomeRouteDependencies["trackedPoolMarket"]>>;
  trackedPoolLaunches?: SocialHomeRouteDependencies["trackedPoolLaunches"];
}> = {}): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  // Each test database starts with an empty stored ranking, and without blast-infra's.
  resetTraderRankingReadiness();
  resetAccountPnlRankProbe();
  const now = options.nowMs ?? Date.now();
  checkpoint = 50_000;
  const mayaBuy1 = buy(W.mayaA, ORBIT, 40, now - 50 * MINUTE);
  const leoSell = sell(W.leo, ORBIT, 40, now - 9 * MINUTE);
  const cyQuietBuy = buy(W.cy, QUIET, 5, now - 30 * HOUR);
  const split = activity("trade_buy", W.anon, ORBIT, now - 20 * MINUTE, { tx_slot: 7, event_slot: 1, part: 0, quote_amount: "3000000", usd_value: "3.00", coin_amount: "60000000000" });
  const rows: ChainActivityRow[] = [
    mayaBuy1,
    buy(W.mayaA, ORBIT, 30, now - 30 * MINUTE),
    buy(W.mayaB, ORBIT, 30, now - 4 * MINUTE),
    sell(W.mayaA, ORBIT, 25, now - 2 * MINUTE),
    leoSell,
    buy(W.jules, ORBIT, 250, now - 12 * MINUTE),
    buy(W.priv, ORBIT, 7, now - 15 * MINUTE),
    buy(W.late, ORBIT, 8, now - 16 * MINUTE),
    split,
    { ...split, checkpoint: split.checkpoint, part: 1, quote_amount: "2000000", usd_value: "2.00", coin_amount: "40000000000" },
    buy(W.anon, ORBIT, 1, now - 25 * HOUR),
    buy(W.anon, ORBIT, 999, now + 5 * MINUTE),
    // Stamped with the sale, as T-038 writes trades; ORBIT's are the older unstamped rows.
    ...[0, 1, 2, 3].map((n) => buy(W.satoshi, EMAN, 100 + n, now - (3 - n) * HOUR - 10 * MINUTE, { presale_id: P.eman })),
    activity("presale_claim", W.satoshi, EMAN, now - 2 * HOUR, { coin_amount: "500000000000", quote_refund: "0" }),
    cyQuietBuy,
    ...Array.from({ length: 23 }, (_, n) => buy(hex(`cc${n.toString(16).padStart(2, "0")}`), CROWD, 10 + n, now - (23 - n) * MINUTE)),
    commit(W.mayaA, HALO, 100, now - 40 * MINUTE),
    commit(W.mayaB, HALO, 50, now - 35 * MINUTE),
    commit(W.anon, HALO, 20, now - 30 * MINUTE),
    buy(W.anon, { id: P.excluded, symbol: "HID" }, 5000, now - 5 * MINUTE),
    buy(W.anon, { id: P.incomplete, symbol: "INC" }, 5000, now - 5 * MINUTE),
  ];
  const marketCheckpoint = checkpoint;
  // The bucket wholly before the 24 h mark, so the price at that instant is the real bucket's.
  const bucket = Math.floor((now - DAY - 5 * MINUTE) / 300_000) * 300_000;
  // One trade the market pipeline has not committed yet: past the watermark, never counted.
  rows.push(buy(W.anon, ORBIT, 12345, now - MINUTE));
  // The sharing account's wallets are synced (the profile's P&L needs the history complete); the others stay unsynced.
  await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms) VALUES ($1, $3), ($2, $3) ON CONFLICT DO NOTHING", [W.mayaA, W.mayaB, now]);
  await seedChainRead(admin, {
    presales: [
      presale(P.orbit, "ORBIT", "migrated", { start_ms: now - 4 * DAY, end_ms: now - 3 * DAY }),
      presale(P.eman, "EMAN", "migrated", { start_ms: now - 12 * DAY, end_ms: now - 11 * DAY, venue: "bluefin" }),
      presale(P.quiet, "QUIET", "migrated", { start_ms: now - 42 * DAY, end_ms: now - 41 * DAY }),
      presale(P.crowd, "CROWD", "migrated", { start_ms: now - 6 * DAY, end_ms: now - 5 * DAY }),
      presale(P.halo, "HALO", "open", { start_ms: now - DAY, end_ms: now + 2 * HOUR, total_commitments: "170000000", participants: 3 }),
      presale(P.after, "AFTR", "migrated", { start_ms: now - 9 * DAY, end_ms: now - 8 * DAY, venue: "aftermath", pool_id: null }),
      presale(P.incomplete, "INC", "migrated", { sale_symbol: null, sale_name: null, sale_icon_url: null, sale_decimals: null }),
    ],
    presale_lifecycle: [
      { presale_id: P.orbit, state: "opened", digest: "Op1".padEnd(44, "4"), timestamp_ms: now - 4 * DAY, checkpoint: 40_001 },
      { presale_id: P.orbit, state: "migrated", digest: "Mg1".padEnd(44, "4"), timestamp_ms: now - 2 * DAY, checkpoint: 40_002 },
      { presale_id: P.eman, state: "migrated", digest: "Mg2".padEnd(44, "4"), timestamp_ms: now - 10 * DAY, checkpoint: 40_003 },
      { presale_id: P.quiet, state: "migrated", digest: "Mg3".padEnd(44, "4"), timestamp_ms: now - 40 * DAY, checkpoint: 40_004 },
      { presale_id: P.crowd, state: "migrated", digest: "Mg4".padEnd(44, "4"), timestamp_ms: now - 5 * DAY, checkpoint: 40_005 },
      { presale_id: P.after, state: "migrated", digest: "Mg5".padEnd(44, "4"), timestamp_ms: now - 8 * DAY, checkpoint: 40_006 },
      { presale_id: P.halo, state: "opened", digest: "Op6".padEnd(44, "4"), timestamp_ms: now - DAY, checkpoint: 40_007 },
    ],
    prices: [
      { coin_type: QUOTE, usd_price: "1", as_of_ms: now, source: "pyth" },
      { coin_type: SUI, usd_price: "3.5", as_of_ms: now, source: "pyth" },
      { coin_type: coinOf(P.orbit, "ORBIT"), usd_price: "0.05", as_of_ms: now - 10_000, source: "pool" },
      // A quiet pool retains its last observed price and timestamp.
      { coin_type: coinOf(P.eman, "EMAN"), usd_price: "0.2", as_of_ms: now - 10 * MINUTE, source: "pool" },
      { coin_type: coinOf(P.crowd, "CROWD"), usd_price: "0.01", as_of_ms: now, source: "pool" },
    ],
    price_history: [
      { coin_type: coinOf(P.orbit, "ORBIT"), resolution: "5m", bucket_ms: bucket, usd_price: "0.04", as_of_ms: bucket + MINUTE, source: "pool" },
    ],
    // The biggest holders of ORBIT: jules; maya's two wallets as one; the pool (excluded); an anonymous dust holder.
    coin_balances: [
      { coin_type: coinOf(P.orbit, "ORBIT"), owner: W.jules, balance: "5000000000000", updated_checkpoint: 45_000 },
      { coin_type: coinOf(P.orbit, "ORBIT"), owner: W.mayaA, balance: "1000000000000", updated_checkpoint: 45_000 },
      { coin_type: coinOf(P.orbit, "ORBIT"), owner: W.mayaB, balance: "500000000000", updated_checkpoint: 45_000 },
      { coin_type: coinOf(P.orbit, "ORBIT"), owner: hex("9001"), balance: "100000000000000", updated_checkpoint: 45_000 },
      { coin_type: coinOf(P.orbit, "ORBIT"), owner: W.anon, balance: "60000000000", updated_checkpoint: 45_000 },
      ...Array.from({ length: 12 }, (_, index) => ({ coin_type: coinOf(P.orbit, "ORBIT"), owner: hex(`f${(index + 1).toString(16).padStart(3, "0")}`), balance: (BigInt(index + 1) * 1_000_000_000n).toString(), updated_checkpoint: 45_000 })),
    ],
    coin_holder_history: [
      { coin_type: coinOf(P.orbit, "ORBIT"), checkpoint: 40_002, timestamp_ms: now - 2 * DAY, holders: 10 },
      { coin_type: coinOf(P.orbit, "ORBIT"), checkpoint: 45_000, timestamp_ms: now - HOUR, holders: 42 },
      // The crowd's 23 buyers are 23 new holders since yesterday.
      { coin_type: coinOf(P.crowd, "CROWD"), checkpoint: 40_005, timestamp_ms: now - 5 * DAY, holders: 0 },
      { coin_type: coinOf(P.crowd, "CROWD"), checkpoint: 45_001, timestamp_ms: now - MINUTE, holders: 23 },
    ],
    activity: rows,
  });
  await admin.query(advanceWatermark(marketCheckpoint, 0, "market"));
  await admin.query(advanceWatermark(checkpoint, 0, "presale"));
  const since = new Date(now - 400 * DAY).toISOString();
  const people: readonly [string, string, readonly string[], "public" | "private", string | null][] = [
    ["maya", A.maya, [W.mayaA, W.mayaB], "public", since],
    ["leo", A.leo, [W.leo], "public", since],
    ["jules", A.jules, [W.jules], "public", since],
    ["priv", A.priv, [W.priv], "private", null],
    ["late", A.late, [W.late], "public", new Date(now - 10 * MINUTE).toISOString()],
    ["satoshi", A.satoshi, [W.satoshi], "public", since],
    ["cyra", A.cy, [W.cy], "public", since],
    ["ben", A.ben, [W.ben], "public", since],
    ["solo", A.solo, [W.solo], "public", since],
  ];
  for (const [callsign, id, wallets, privacy, sharing] of people) {
    await admin.query(
      // Portfolios hidden in SQL (accounts are born visible since 0211), so Maya's below is the one shown.
      `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, x_avatar_url, privacy, sharing_since, onboarded_at, portfolio_public)
       VALUES ($1, $2, $3, $4, $5, $3, NULL, $6, $7, $8, false)`,
      [id, did(callsign), callsign, `Name ${callsign}`, `x-${callsign}`, privacy, sharing, since],
    );
    for (const wallet of wallets) await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, $3)", [wallet, id, since]);
  }
  // Maya shares her portfolio; nobody else does.
  await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [A.maya]);
  // Jules is widely followed (by everyone but solo); ben follows maya, leo and cyra too; solo follows nobody.
  await admin.query(
    `INSERT INTO social_follows (follower_account_id, target_kind, target_id, source)
     SELECT a.account_id, 'account', $1, 'user' FROM social_accounts a WHERE a.callsign NOT IN ('jules', 'solo')`,
    [A.jules],
  );
  await admin.query(
    `INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1::uuid, 'account', $2, 'user'), ($1::uuid, 'account', $3, 'user'), ($1::uuid, 'account', $4, 'user')`,
    [A.ben, A.maya, A.leo, A.cy],
  );
  const entryOf = (row: ChainActivityRow) => `a:${row.checkpoint}:${row.tx_slot}:${row.event_slot}:${row.part}`;
  await admin.query(
    `INSERT INTO social_whys (why_id, entry_id, author_account_id, text, created_at) VALUES
     ($1, $2, $3, 'In for the pool depth.', now() - interval '45 minutes'),
     ($4, $5, $6, 'Taking profit here.', now() - interval '8 minutes'),
     ($7, $8, $9, 'Still like QUIET long term.', now() - interval '10 minutes')`,
    [uuid(0x100), entryOf(mayaBuy1), A.maya, uuid(0x101), entryOf(leoSell), A.leo, uuid(0x102), entryOf(cyQuietBuy), A.cy],
  );

  const replicaPool = createRuntimePool(urlAs(database.url, "blast_replica"), POOL, "social-home-replica");
  const webPool = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "social-home-web");
  try {
    const replica = autocommitReader(replicaPool, "social");
    const reader = createSocialConfigReader(autocommitReader(webPool, "social"), { now: () => 0 });
    const accounts = new PostgresSocialAccounts(() => webPool);
    // Two kits: trades shown, and hidden as for an outsider while trading is off.
    const kitWith = (trading: boolean) => createSocialRouteKit({
      tradingVisible: () => trading,
      expectedOrigin: ORIGIN,
      verifyAccessToken: createPrivyTokenVerifier({ appId: APP_ID, verificationKey: keys.publicKey.export({ format: "pem", type: "spki" }).toString() }),
      limiter: new PostgresRateLimitEnforcer({ pool: webPool, subjectPepper: PEPPER }),
      accounts,
      primary: () => webPool,
    });
    // The traders' P&L reads the indexed ledger on the replica, with every
    // linked wallet's trades; who shares a portfolio is read on the primary.
    const readNow = () => now + (options.elapsedMs?.() ?? 0);
    const caches = options.cached ? {
      appHome: createReadCache<AppHome>(10_000, 16, readNow),
      appHomeFiltered: createReadCache<AppHome>(10_000, 64, readNow),
      discover: createReadCache<HomeCoinsPage>(10_000, 64, readNow),
      discoverBase: createReadCache<HomeDiscoverBase>(10_000, 6, readNow),
      fillingCurves: createReadCache<HomeDiscoverBase>(10_000, 2, readNow, { ms: 20_000, label: "test.filling-curves" }),
      coins: createReadCache<HomeCoinsByIds>(10_000, 64, readNow),
      marketRows: createReadCache<MarketSnapshot>(10_000, 512, readNow),
      portfolios: createReadCache<ReadonlyMap<string, TraderPortfolioRead>>(10_000, 64, readNow),
      weekProfits: createReadCache<WeekProfits>(WEEK_TRADERS_TTL_MS, 2, readNow),
      traderResults: createReadCache<ListedTrader | null>(10_000, 64, readNow),
      traderSales: createReadCache<TraderSales>(10_000, 64, readNow),
    } : undefined;
    const { trackedPoolMarket, trackedPoolLaunches } = options;
    const shared = options.cached ? createPublicPresaleReader(readNow) : undefined;
    // The production wiring, with the reads it runs recorded: the timeout it ran under, and the reads on its connection.
    const realBoundedRead = boundedTransactionRead(() => replicaPool, "test.home.bounded_read");
    const boundedRead: HomeReadContext["boundedRead"] = (statementTimeoutMs, read, startBy) => {
      boundedStarts.push(startBy !== undefined);
      return realBoundedRead(statementTimeoutMs, async (db) => {
        boundedTimeouts.push((await db.read<{ statement_timeout: string }>("SHOW statement_timeout")).rows[0]!.statement_timeout);
        return read({ read: (...args: Parameters<typeof db.read>) => { boundedReads.count += 1; return db.read(...args); } });
      }, startBy);
    };
    // Keep comparing the legacy ranking sources directly. The public route always uses filtered snapshots.
    const compare: typeof readHomeTraders = (db, window, context, query) =>
      readHomeTraders(db, window, { ...context, liveMarkets: false }, query);
    const common = { readTraders: compare, boundedRead, database: () => replica, ledgerDatabase: () => autocommitReader(webPool, "social"), wallets: accounts, config: reader.getSocialConfig, now: readNow, terms, caches, shared, trackedPoolMarket: trackedPoolMarket && (() => trackedPoolMarket(now)), trackedPoolLaunches };
    const all = createSocialHomeRoutes({ ...common, kit: kitWith(true) });
    const marketBoard = createSocialHomeRoutes({ ...common, readTraders: readHomeTraders, kit: kitWith(true) });
    const infraBoard = createSocialHomeRoutes({ ...common, kit: kitWith(true), tradersInfraRank: true });
    const hidden = createSocialHomeRoutes({ ...common, kit: kitWith(false) });
    const get = (path: string, headers: Record<string, string> = {}) => new Request(`${ORIGIN}${path}`, { headers: { "x-forwarded-for": "203.0.113.7", ...headers } });
    const discoverWith = (visible: typeof all, tradeHidden: typeof hidden): Fixture["discover"] => (query = "", options = {}) =>
      (options.trades === false ? tradeHidden : visible).DISCOVER(get(`/api/social/home${query}`, options.headers), testClient());
    await run({
      admin,
      now,
      replica,
      replicaPool,
      discover: discoverWith(all, hidden),
      appHome: (query = "", options = {}) => (options.trades === false ? hidden : all).APP_HOME(get(`/api/app/home${query}`), testClient()),
      publishedHome: (window) => all.readAppHome(window),
      appHomeInstance: (database, buildReads) => {
        const routes = createSocialHomeRoutes({ ...common, kit: kitWith(true), database, filteredBuilds: 1, buildReads });
        return (query) => routes.APP_HOME(get(`/api/app/home${query}`), testClient());
      },
      discoverInstance: (overrides) => discoverWith(
        createSocialHomeRoutes({ ...common, ...overrides, kit: kitWith(true) }),
        createSocialHomeRoutes({ ...common, ...overrides, kit: kitWith(false) }),
      ),
      coins: (query, options = {}) => (options.trades === false ? hidden : all).COINS(get(`/api/social/home/coins${query}`), testClient()),
      thread: (query) => all.ACTIVITY(get(`/api/social/home/activity${query}`), testClient()),
      market: (query) => all.MARKET(get(`/api/social/home/market${query}`), testClient()),
      holders: (query) => all.HOLDERS(get(`/api/social/home/holders${query}`), testClient()),
      discussion: (query) => all.DISCUSSION(get(`/api/social/home/discussion${query}`), testClient()),
      marketBoard: query => marketBoard.TRADERS(get(`/api/social/home/traders${query}`), testClient()),
      traders: (query = "", options = {}) => (options.trades === false ? hidden : query.includes("markets=") ? marketBoard : all).TRADERS(get(`/api/social/home/traders${query}`), testClient()),
      weekTraders: (authorization) => all.WEEK_TRADERS(get(WEEK_TRADERS_PATH, authorization === undefined ? {} : { authorization }), testClient()),
      tradersInfra: (query = "") => infraBoard.TRADERS(get(`/api/social/home/traders${query}`), testClient()),
      web: autocommitReader(webPool, "social"),
      traderPnl: (clock, rows) => createTraderPnlRefresher({
        rows,
        replica: () => replica,
        primary: () => autocommitReader(webPool, "social"),
        write: (operation) => withTransaction(webPool, (tx) => operation(tx.forModule("social"))),
        wallets: accounts,
        now: clock,
      }),
      following: (callsign, body, query = "") => all.FOLLOWING(new Request(`${ORIGIN}/api/social/me/home/following${query}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", origin: ORIGIN, ...(callsign ? { authorization: bearer(did(callsign)) } : {}) },
        body: JSON.stringify(body),
      }), testClient("203.0.113.7")),
      ids: { mayaBuy1: entryOf(mayaBuy1), leoSell: entryOf(leoSell), cyQuietBuy: entryOf(cyQuietBuy) },
      forget: () => { for (const cache of Object.values(caches ?? {})) cache.clear(); },
    });
  } finally {
    await Promise.all([admin.end(), replicaPool.end(), webPool.end()]);
    await database.drop();
  }
}

async function ok<T>(response: Response, schema: Parameters<typeof validator.validate>[0], cache = PUBLIC): Promise<T> {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(validator.validate(schema, body).errors, []);
  assert.equal(response.headers.get("cache-control"), cache);
  assert.ok(response.headers.get("x-request-id"));
  return body as T;
}

const symbols = (coins: readonly HomeCoin[]) => coins.map((coin) => coin.symbol);
const keysOf = (rows: readonly { key: string }[]) => rows.map((row) => row.key);
// The tracked pools have no launch date. Their fallback order is by coin type.
const TRACKED = [...trackedPoolCoins()].sort((a, b) => a.coinType.localeCompare(b.coinType));
const TRACKED_SYMBOLS: readonly string[] = TRACKED.map((coin) => coin.symbol);
// The fixture's own coins, in the default order, ahead of the idle tracked pools.
const FIXTURE_SYMBOLS = ["CROWD", "ORBIT", "EMAN", "AFTR", "QUIET"];
// The first default-size page of a list.
const firstPage = (list: readonly string[]) => list.slice(0, HOME_PAGE_DEFAULT);

test("one leased publisher reads the replica, advances quiet source floors, and fences failed and expired writers", { skip }, async (t) => {
  const url = process.env.BLAST_TEST_REDIS_URL;
  assert.ok(url && new URL(url).hostname === "127.0.0.1");
  const redis = createRedisConnection(url, "quota");
  const namespace = `rank-fixture:${randomUUID()}`;
  const key = homeRankSnapshotKey(namespace);
  const latest = async () => {
    const wire = await redis.execute(["GET", key]);
    assert.equal(typeof wire, "string");
    return homeRankSnapshotSchema.parse(JSON.parse(String(wire)));
  };
  try {
    await withFixture(async ({ replicaPool, now }) => {
      const { snapshot: initial, asOf } = await withTransaction(replicaPool, tx =>
        readDiscoverRankSource(tx.forModule("social"), { nowMs: now, terms, hiddenKinds: [] }, 1),
      { isolationLevel: "REPEATABLE READ" });
      let candidate = initial;
      let visible = false;
      let reads = 0;
      let suspended: ReturnType<typeof Promise.withResolvers<void>> | undefined;
      let entered = Promise.withResolvers<void>();
      const first = createHomeRankPublisher({ redis, namespace, visible: () => visible, read: async () => {
        reads++;
        entered.resolve();
        await suspended?.promise;
        return { snapshot: candidate, asOf };
      } });
      let sourceError = false;
      let otherReads = 0;
      const second = createHomeRankPublisher({ redis, namespace, visible: () => true, read: async () => {
        otherReads++;
        if (sourceError) throw new Error("source failed");
        return { snapshot: candidate, asOf };
      } });

      assert.equal(await first.tick(), "disabled");
      assert.equal(reads, 0);
      visible = true;
      suspended = Promise.withResolvers<void>();
      const firstPass = first.tick();
      await entered.promise;
      assert.equal(first.tick(), firstPass);
      assert.equal(await second.tick(), "standby");
      assert.equal(otherReads, 0);
      suspended.resolve();
      assert.equal(await firstPass, "published");
      const original = await latest();
      assert.deepEqual(original, initial);
      assert.equal(reads, 1);

      const ttl = () => redis.execute(["PTTL", key]).then(Number);
      assert.ok(await ttl() > 0 && await ttl() <= 15_000);
      // Shorten only the fixture's delivery key. A confirmed quiet read must renew it.
      await redis.execute(["PEXPIRE", key, "5000"]);
      candidate = { ...initial, market_checkpoint: initial.market_checkpoint + 1 };
      assert.equal(await first.tick(), "unchanged");
      assert.ok(await ttl() > 5_000);
      assert.deepEqual(await latest(), original);
      const changedRows = initial.rows.map((row, index) => index ? row : { ...row, symbol: "CHANGED" });
      candidate = { ...initial, rows: changedRows };
      assert.equal(await first.tick(), "regressed");
      assert.deepEqual(await latest(), original);

      candidate = { ...candidate, market_checkpoint: initial.market_checkpoint + 1 };
      entered = Promise.withResolvers<void>();
      suspended = Promise.withResolvers<void>();
      const expired = first.tick();
      await entered.promise;
      // Expire only this fixture's lease while its former owner is suspended.
      await redis.execute(["PEXPIRE", key + ":lease", "0"]);
      assert.equal(await second.tick(), "published");
      const next = await latest();
      assert.equal(next.revision, original.revision + 1);
      assert.deepEqual(next.rows, changedRows);
      suspended.resolve();
      assert.equal(await expired, "lost_lease");
      await first.stop();

      await redis.execute(["PEXPIRE", key, "5000"]);
      sourceError = true;
      await assert.rejects(second.tick(), /source failed/);
      sourceError = false;
      candidate = { ...candidate, clock_ms: initial.clock_ms - 1 };
      assert.equal(await second.tick(), "regressed");
      candidate = { ...initial, market_checkpoint: initial.market_checkpoint + 1, presale_checkpoint: initial.presale_checkpoint - 1 };
      assert.equal(await second.tick(), "regressed");
      if (initial.dex_clock_ms !== null) {
        candidate = { ...initial, market_checkpoint: initial.market_checkpoint + 1, dex_clock_ms: null };
        assert.equal(await second.tick(), "regressed");
      }
      candidate = { ...next, rows: next.rows.map(row => ({ ...row, name: "é".repeat(8192) })) };
      await assert.rejects(second.tick(), /16 KiB/);
      assert.deepEqual(await latest(), next);
      assert.ok(await ttl() > 0 && await ttl() <= 5_000);
      // A stale reader and source errors above never renewed delivery. Expire the
      // remaining fixture window; an identical successful read restores a newer revision.
      await redis.execute(["PEXPIRE", key, "0"]);
      assert.equal(await redis.execute(["GET", key]), null);
      sourceError = true;
      await assert.rejects(second.tick(), /source failed/);
      assert.equal(await redis.execute(["GET", key]), null);
      sourceError = false;
      candidate = { ...next, clock_ms: initial.clock_ms - 1 };
      assert.equal(await second.tick(), "regressed");
      assert.equal(await redis.execute(["GET", key]), null);
      candidate = next;
      assert.equal(await second.tick(), "published");
      const recovered = await latest();
      assert.equal(recovered.revision, next.revision + 1);
      assert.deepEqual(recovered.rows, next.rows);
      await second.stop();

      const restarted = createHomeRankPublisher({ redis, namespace, visible: () => true, read: async () => ({ snapshot: { ...next, rows: initial.rows }, asOf }) });
      try {
        assert.equal(await restarted.tick(), "published");
        const final = await latest();
        assert.equal(final.revision, recovered.revision + 1);
        t.diagnostic(`published revisions ${original.revision}, ${next.revision}, ${final.revision}, ${final.rows.length} rows`);
      } finally {
        await restarted.stop();
      }
    });
  } finally {
    redis.close();
  }
});

test("unchanged rank data expires when either committed pipeline stalls, even if the replica still answers", { skip }, async () => {
  const url = process.env.BLAST_TEST_REDIS_URL;
  assert.ok(url && new URL(url).hostname === "127.0.0.1");
  const redis = createRedisConnection(url, "quota");
  const namespace = `rank-stalled:${randomUUID()}`;
  const key = homeRankSnapshotKey(namespace);
  try {
    await withFixture(async ({ admin, replicaPool, now }) => {
      let wall = now;
      const stamp = async (market: number, presale: number) => {
        await admin.query("UPDATE watermarks SET timestamp_ms_hi_inclusive = CASE WHEN pipeline = 'market' THEN $1::bigint ELSE $2::bigint END", [market, presale]);
      };
      const read = () => withTransaction(replicaPool, tx =>
        readDiscoverRankSource(tx.forModule("social"), { nowMs: wall, terms, hiddenKinds: [] }, 1),
      { isolationLevel: "REPEATABLE READ" });
      const publisher = createHomeRankPublisher({ redis, namespace, visible: () => true, read, now: () => wall });
      try {
        await stamp(now, now);
        assert.equal(await publisher.tick(), "published");
        wall = now + 55_000;
        assert.equal(await publisher.tick(), "unchanged");
        const remaining = Number(await redis.execute(["PTTL", key]));
        assert.ok(remaining > 0 && remaining <= 5_001);
        wall = now + 60_001;
        assert.equal(await publisher.tick(), "delayed");
        assert.ok(Number(await redis.execute(["PTTL", key])) <= remaining);
        // Consume the remaining fixture TTL without a real-time wait.
        await redis.execute(["PEXPIRE", key, "0"]);
        for (const [market, presale] of [[wall, now], [now, wall]] as const) {
          await stamp(market, presale);
          const { snapshot, asOf } = await read();
          assert.equal(snapshot.clock_ms, wall);
          // A missing DEX coverage view cannot hide a stalled market pipeline.
          assert.equal(snapshot.dex_clock_ms, null);
          assert.equal(asOf.timestamp_ms, now);
          assert.equal(await publisher.tick(), "delayed");
          assert.equal(await redis.execute(["GET", key]), null);
        }
        // The database's own lag also gates an application whose clock is behind.
        wall = now - 90_000;
        await stamp(wall, wall);
        assert.ok((await read()).asOf.lag_ms > 60_000);
        assert.equal(await publisher.tick(), "delayed");
        assert.equal(await redis.execute(["GET", key]), null);

        // A slow read can cross the lag limit while the application clock is behind.
        wall = now - 1_000;
        await stamp(wall, wall);
        const candidate = await read();
        const delayedRead = createHomeRankPublisher({
          redis,
          namespace: namespace + ":elapsed",
          visible: () => true,
          read: async () => {
            wall += 2_000;
            return { ...candidate, asOf: { ...candidate.asOf, lag_ms: 59_000 } };
          },
          now: () => wall,
        });
        try {
          assert.equal(await delayedRead.tick(), "delayed");
        } finally {
          await delayedRead.stop();
        }

        wall = now + 60_002;
        await stamp(wall, wall);
        assert.equal(await publisher.tick(), "published");
        const recovered = homeRankSnapshotSchema.parse(JSON.parse(String(await redis.execute(["GET", key]))));
        assert.equal(recovered.revision, 2);
      } finally {
        await publisher.stop();
      }
    });
  } finally {
    redis.close();
  }
});

test("public Trending ranks and counts only eligible quote types before filling its first page", { skip }, () =>
  withFixture(async ({ admin, now, replicaPool, discoverInstance }) => {
    async function compare() {
      return withTransaction(replicaPool, async tx => {
        const db = tx.forModule("social");
        const page = await discoverInstance({ database: () => db, now: () => now })(withHomeDiscoverDetails("?presales=1"));
        const http = homeCoinsPageReadSchema.parse(await page.json());
        const rank = await readDiscoverShadow(db, { nowMs: now, terms, hiddenKinds: [] }, 1);
        assert.deepEqual(rank.rows.map(row => row.key), http.coins.map(coin => coin.presale_id ?? coin.coin_type));
        assert.equal(rank.total, http.total);
        return rank;
      }, { isolationLevel: "REPEATABLE READ" });
    }
    // A symbol alone does not identify Test SUI.
    await admin.query("UPDATE blast_infra_fixture.presales SET sale_symbol = 'TSUI' WHERE presale_id = $1", [P.orbit]);
    const initial = await compare();
    assert.ok(initial.rows.some(row => row.key === P.orbit && row.symbol === "TSUI"));
    for (const type of [CREATE_TEST_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE.replace(/^0x[0-9a-f]+/, address => "0x" + address.slice(2).toUpperCase())]) {
      await admin.query("UPDATE blast_infra_fixture.presales SET quote_type = $2 WHERE presale_id = $1", [P.orbit, type]);
      const filtered = await compare();
      assert.equal(filtered.total, initial.total - 1);
      assert.equal(filtered.rows.length, HOME_PAGE_DEFAULT);
      assert.ok(filtered.rows.every(row => row.key !== P.orbit));
    }
  }),
);

test("Discover shadow matches a full HTTP read as an off-page market enters and its last trade expires", { skip }, async (t) =>
  withFixture(async ({ admin, now, replicaPool, discoverInstance }) => {
    const path = withHomeDiscoverDetails("?presales=1");
    async function compare(revision: number, at: number) {
      return withTransaction(replicaPool, async (tx) => {
        const db = tx.forModule("social");
        const discover = discoverInstance({ database: () => db, now: () => at });
        const shadow = await readDiscoverShadow(db, { hiddenKinds: [], nowMs: at, terms }, revision);
        const wire = encodeDiscoverShadow(shadow);
        async function fullPage(url: string) {
          const response = await discover(url);
          assert.equal(response.status, 200);
          return homeCoinsPageReadSchema.parse(await response.json());
        }
        const full = await fullPage(path);
        assert.deepEqual(shadow.rows.map(row => row.key), full.coins.map(coin => coin.presale_id ?? coin.coin_type));
        assert.equal(shadow.total, full.total);
        assert.equal(shadow.clock_ms, full.clock_ms);
        for (const [index, coin] of full.coins.entries()) {
          const row = shadow.rows[index]!;
          assert.deepEqual([row.coin_type, row.symbol, row.name, row.icon_url, row.lifecycle, row.venue],
            [coin.coin_type, coin.symbol, coin.name, coin.icon_url, coin.lifecycle, coin.venue]);
          assert.deepEqual([row.score, row.participants, row.activity_events],
            [coin.rank.score, coin.activity.participants, coin.activity.events]);
          const amounts = [...coin.activity.bought, ...coin.activity.sold, ...coin.activity.committed];
          const priced = amounts.filter(amount => amount.usd !== null);
          // HTTP serves activity amounts to two decimal places; sum their integer cents independently.
          const cents = priced.reduce((sum, amount) => sum + BigInt(amount.usd!.replace(".", "")), 0n);
          const expected = coin.dex_volume ? coin.dex_volume.usd : priced.length ? `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}` : null;
          if (expected === null) assert.equal(row.volume_usd, null);
          else {
            assert.notEqual(row.volume_usd, null);
            assert.equal(compareDecimal(row.volume_usd!, expected), 0);
          }
          assert.equal(row.volume_source, coin.dex_volume ? "dex_volume" : "activity");
          assert.equal(row.volume_below_cent, !coin.dex_volume && cents === 0n && priced.some(amount => BigInt(amount.atoms) > 0n));
          assert.equal(row.volume_complete, coin.dex_volume?.usd_complete ?? (priced.length > 0 && amounts.every(amount => amount.usd_complete)));
        }
        t.diagnostic(`revision ${revision}, ${shadow.rows.length} rows of ${shadow.total}, ${Buffer.byteLength(wire)} UTF-8 bytes`);
        return { shadow, next: (await fullPage(path + "&page=2")).coins };
      }, { isolationLevel: "REPEATABLE READ" });
    }
    const tiny = buy(W.anon, QUIET, 0.004, now - MINUTE, { usd_value: "0.004" });
    await seedChainRead(admin, { activity: [tiny] });
    await admin.query("UPDATE public.watermarks SET checkpoint_hi_inclusive=$1, timestamp_ms_hi_inclusive=$2", [tiny.checkpoint, now]);
    const first = await compare(1, now);
    const quiet = first.shadow.rows.find(row => row.key === P.quiet);
    assert.ok(quiet?.volume_below_cent);
    assert.equal(quiet.volume_usd, "0.00");
    const entrant = first.next[0]!;
    assert.ok(entrant && !first.shadow.rows.some(row => row.coin_type === entrant.coin_type));
    const event = { ...buy(W.anon, ORBIT, 100000, now), presale_id: entrant.presale_id, coin_type: entrant.coin_type };
    await seedChainRead(admin, { activity: [event] });
    await admin.query("UPDATE public.watermarks SET checkpoint_hi_inclusive=$1, timestamp_ms_hi_inclusive=$2", [event.checkpoint, now]);
    const second = await compare(2, now);
    assert.ok(second.shadow.rows.some(row => row.coin_type === entrant.coin_type && row.activity_events > 0));
    const halo = second.shadow.rows.find(row => row.key === P.halo);
    assert.ok(halo && halo.participants > 0 && halo.trades === null);
    await admin.query("UPDATE public.watermarks SET timestamp_ms_hi_inclusive=$1", [now + DAY]);
    const before = await compare(3, now + DAY - 1);
    assert.ok(before.shadow.rows.some(row => row.coin_type === entrant.coin_type && row.activity_events > 0));
    const third = await compare(4, now + DAY);
    assert.ok(!third.shadow.rows.some(row => row.coin_type === entrant.coin_type), "the cutoff removes the entrant without a new trade");
  }));

test("Home origin cache spends the edge freshness budget, is one read for every process, and keeps trade-filtered results separate", { skip }, async () => {
  let elapsed = 0;
  await withFixture(async ({ discover, admin, forget }) => {
    const first = await ok<HomeCoinsPage>(await discover(), "home-coins-page");
    elapsed = 2_500;
    const cached = await ok<HomeCoinsPage>(await discover(), "home-coins-page", "public, s-maxage=7, stale-while-revalidate=20");
    assert.deepEqual(cached, first);
    const hidden = await ok<HomeCoinsPage>(await discover("", { trades: false }), "home-coins-page");
    assert.notDeepEqual(hidden.coins, first.coins, "Trade-hidden requests must not reuse visible trade results");
    await admin.query("UPDATE blast_infra_fixture.presales SET sale_symbol = 'REFRESHED' WHERE presale_id = $1", [P.orbit]);
    // Another sort of the same window reuses the window read: same coins, no new read.
    const volume = await ok<HomeCoinsPage>(await discover("?sort=trending"), "home-coins-page", "public, s-maxage=7, stale-while-revalidate=20");
    assert.equal(volume.coins.find((coin) => coin.presale_id === P.orbit)?.symbol, first.coins.find((coin) => coin.presale_id === P.orbit)?.symbol);
    // Another process sends the same read with the same remaining freshness, without reading the window again.
    forget();
    assert.deepEqual(await ok<HomeCoinsPage>(await discover(), "home-coins-page", "public, s-maxage=7, stale-while-revalidate=20"), first);
    elapsed = 11_000;
    const refreshed = await ok<HomeCoinsPage>(await discover(), "home-coins-page");
    assert.equal(refreshed.coins.find((coin) => coin.presale_id === P.orbit)?.symbol, "REFRESHED");
  }, { cached: true, elapsedMs: () => elapsed });
});

test("Discover reuses one facts read across API instances and preserves the full page, its scope and its age", { skip }, async (t) => {
  const url = process.env.BLAST_TEST_REDIS_URL;
  assert.ok(url);
  assert.equal(new URL(url).hostname, "127.0.0.1");
  const connections = [createRedisConnection(url, "cache"), createRedisConnection(url, "cache")];
  t.after(() => { for (const connection of connections) connection.close(); });
  for (const connection of connections) {
    await connection.warm();
    assert.equal(await connection.execute(["PING"]), "PONG");
  }
  const namespace = `home-facts:${randomUUID()}`;
  await withFixture(async ({ now, replica, discoverInstance }) => {
    let reads = 0;
    let pageBuilds = 0;
    let proveOverlap = false;
    const sharedActivity = Promise.withResolvers<void>();
    let elapsed = 0;
    const readNow = () => now + elapsed;
    t.mock.method(Date, "now", readNow);
    const db: ReadableDatabase = {
      async read(text, values, rowMode) {
        if (text.includes("AS holders_at_start")) reads++;
        if (text.includes("AS events_total")) pageBuilds++;
        if (proveOverlap && text.includes("AS atoms") && text.includes("home_who")) {
          if (text.includes("jsonb_to_recordset")) sharedActivity.resolve();
          else await sharedActivity.promise;
        }
        // Give each request the same observed watermark for full JSON comparisons.
        return replica.read(text.replace("presale_timestamp_ms, observed_ms", `presale_timestamp_ms, ${now}::text AS observed_ms`), values, rowMode);
      },
    };
    const api = (connection: typeof connections[number]) => discoverInstance({
      database: () => db,
      now: readNow,
      shared: createPublicReadCache(connection, namespace, PEPPER, PUBLIC_READ_OPTIONS.social),
      caches: {
        discover: createReadCache(10_000, 64, readNow),
        discoverBase: createReadCache(10_000, 12, readNow),
      },
    });
    const [first, second] = connections.map(api);
    const uncached = discoverInstance({ database: () => db, now: readNow });
    const flags = "mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1&curve=1&recent_buys=2&ranked=1";
    const cases = [
      ["stage=all&sort=relevant&presales=1", true],
      ["stage=almost&sort=progress", true],
      ["stage=new&sort=newest", true],
      ["stage=all&sort=held", false],
    ] as const;
    for (const window of ["1h", "24h"]) {
      for (const [query, trades] of cases) {
        const path = `?window=${window}&${query}&${flags}&limit=2`;
        const expected = await ok<HomeCoinsPage>(await uncached(path, { trades }), "home-coins-page");
        const nextPage = expected.next_cursor ? `&cursor=${encodeURIComponent(expected.next_cursor)}` : "&page=2";
        const nextPath = path + nextPage;
        const expectedNext = await ok<HomeCoinsPage>(await uncached(nextPath, { trades }), "home-coins-page");
        const before = reads;
        // Different pages contend for the same facts. On the first pair, hold the
        // owner's activity read until the peer reads activity from the shared facts.
        proveOverlap = window === "1h" && query === cases[0][0];
        const deadline = setTimeout(() => sharedActivity.reject(new Error("Facts must publish while activity is pending")), 5_000);
        const [page, next] = await Promise.all([first(path, { trades }), second(nextPath, { trades })])
          .finally(() => clearTimeout(deadline));
        proveOverlap = false;
        assert.deepEqual(await ok<HomeCoinsPage>(page, "home-coins-page"), expected);
        assert.deepEqual(await ok<HomeCoinsPage>(next, "home-coins-page"), expectedNext);
        assert.equal(reads - before, 1, `exactly one facts query across both instances for ${path}`);
      }
    }
    const query = "?window=24h&stage=all&sort=relevant&presales=1&" + flags;
    elapsed = 2_500;
    const later = await ok<HomeCoinsPage>(await second(query + "&limit=3"), "home-coins-page", "public, s-maxage=7, stale-while-revalidate=20");
    assert.equal(later.as_of.lag_ms, 0);
    const before = reads;
    const pagesBefore = pageBuilds;
    elapsed = 10_000;
    const refreshed = await Promise.all(connections.map((connection) => api(connection)(query + "&limit=3")));
    const [pageA, pageB] = await Promise.all(refreshed.map((response) => ok<HomeCoinsPage>(response, "home-coins-page")));
    assert.deepEqual(pageA, pageB);
    assert.equal(reads - before, 1, "a page added later cannot outlive its facts");
    assert.equal(pageBuilds - pagesBefore, 1, "the refreshed page is shared across instances");

    const trend = "?window=24h&sort=trending&presales=1&limit=1&" + flags;
    const start = await ok<HomeCoinsPage>(await first(trend), "home-coins-page");
    assert.ok(start.next_cursor);
    elapsed += 11_000;
    const continued = await ok<HomeCoinsPage>(await second(trend + "&cursor=" + encodeURIComponent(start.next_cursor)), "home-coins-page");
    assert.ok(continued.coins.length && continued.coins[0]?.coin_type !== start.coins[0]?.coin_type);
    const cached = createPublicReadCache(connections[0], namespace, PEPPER, PUBLIC_READ_OPTIONS.social);
    await assert.rejects(cached("home.discover:v2:ordinary", async () => 1, 10_001), /TTL/);
    await assert.rejects(cached("home.trending:oversized", async () => 1, 300_001), /TTL/);
  });
});

test("Discover exposes only the latest confirmed buy per coin in its opt-in response", { skip }, () =>
  withFixture(async ({ admin, discover, now }) => {
    const older = buy(W.mayaA, ORBIT, 80, now - 6_000);
    const latest = buy(W.mayaA, ORBIT, 1.25, now - 6_000, { quote_type: SUI, quote_amount: "1250000000" });
    const other = buy(W.leo, EMAN, 4, now - 5_000, { presale_id: P.eman });
    const dust = buy(W.leo, ORBIT, 0.09, now - 5_500);
    const unpriced = buy(W.leo, EMAN, 4, now - 5_000, { presale_id: P.eman, usd_value: null });
    const recentSell = sell(W.leo, ORBIT, 200, now - 4_000);
    const uncommitted = buy(W.mayaA, ORBIT, 999, now - 3_000);
    await seedChainRead(admin, { activity: [older, latest, other, dust, unpriced, recentSell, uncommitted] });
    await admin.query(advanceWatermark(recentSell.checkpoint));

    const read = await discover("?recent_buys=2");
    assert.equal(read.status, 200);
    const page = homeCoinsPageReadSchema.parse(await read.json());
    assert.deepEqual(page.recent_buys?.find(buy => buy.coin_key === P.orbit), {
      coin_key: P.orbit, activity_id: `${latest.checkpoint}:0:0:0`, occurred_at_ms: now - 6_000,
      quote_atoms: "1250000000", quote_symbol: "SUI", quote_decimals: 9, usd: "1.25",
    }, "a newer buy under $0.10 must not replace the real one");
    const eman = page.recent_buys?.find(buy => buy.coin_key === P.eman);
    assert.equal(eman?.quote_atoms, "4000000");
    assert.equal(eman?.usd, undefined, "an unpriced buy still shows, without a dollar value");
    assert.equal(page.recent_buys?.length, 2);
    const olderTab = homeCoinsPageReadSchema.parse(await (await discover("?recent_buys=1")).json());
    assert.deepEqual(olderTab.recent_buys?.map(buy => buy.usd), [undefined, undefined], "a tab from before dollars shipped gets the buys without the new field");
    assert.equal((await ok<HomeCoinsPage>(await discover(), "home-coins-page")).recent_buys, undefined);
    const hidden = await discover("?recent_buys=1", { trades: false });
    assert.equal(homeCoinsPageReadSchema.parse(await hidden.json()).recent_buys, undefined);
  }));

test("Home lists opt in to circulating market cap and rolling change from a known hourly baseline", { skip }, () =>
  withFixture(async ({ admin, coins, discover, following, now }) => {
    const orbitType = coinOf(P.orbit, "ORBIT");
    const hourStart = now - HOUR;
    const bucket = Math.floor(hourStart / (5 * MINUTE)) * (5 * MINUTE);
    await seedChainRead(admin, {
      price_history: [
        { coin_type: orbitType, resolution: "5m", bucket_ms: bucket - 5 * MINUTE, usd_price: "0.10", as_of_ms: bucket - MINUTE, source: "pool" },
        { coin_type: orbitType, resolution: "5m", bucket_ms: bucket, usd_price: "0.20", as_of_ms: hourStart + 1, source: "pool" },
        { coin_type: coinOf(P.eman, "EMAN"), resolution: "5m", bucket_ms: bucket - 15 * MINUTE, usd_price: "0.10", as_of_ms: bucket - 12 * MINUTE, source: "pool" },
        { coin_type: coinOf(P.crowd, "CROWD"), resolution: "5m", bucket_ms: bucket - 5 * MINUTE, usd_price: "0.01", as_of_ms: bucket - MINUTE, source: "pool" },
      ],
      vesting_schedules: [
        { schedule_id: hex("7e1"), presale_id: P.orbit, beneficiary: W.mayaA, total: "100000000000000", claimed: "25000000000000", start_ms: now - DAY, cliff_ms: "0", end_ms: String(now + DAY) },
        { schedule_id: hex("7e2"), presale_id: P.orbit, beneficiary: W.mayaB, total: "999000000000000", claimed: "0", start_ms: now - DAY, cliff_ms: "0", end_ms: String(now + DAY), asset: "quote" },
      ],
    });

    const standard = await ok<HomeCoinsPage>(await discover(), "home-coins-page");
    const enriched = await ok<HomeCoinsPage>(await discover("?mobile_market=1"), "home-coins-page");
    const watchlist = await ok<HomeCoinsByIds>(await coins(`?presale=${P.orbit}&mobile_market=1`), "home-coins-page");
    const followed = await ok<HomeFollowingResponse>(await following("ben", { mode: "coins", window: "24h" }, "?mobile_market=1"), "home-following-response", "private, no-store");
    assert.equal(followed.mode, "coins");
    const orbit = (page: { coins: readonly HomeCoin[] }) => page.coins.find((coin) => coin.presale_id === P.orbit);
    assert.equal(orbit(standard)?.mobile_market, undefined);
    assert.equal(orbit(enriched)?.fdv_usd, "50000.00");
    assert.equal(orbit(enriched)?.change_24h_bps, 2500);
    const expected = { market_cap_usd: "46250.00", change_1h_bps: -5000 };
    assert.deepEqual(orbit(enriched)?.mobile_market, expected);
    const streamed = await ok<HomeCoinsPage>(await discover("?mobile_market=1&live_inputs=1"), "home-coins-page");
    assert.deepEqual(orbit(streamed)?.live_inputs, {
      price_checkpoint: checkpoint - 1, // The final activity fixture is past the market watermark.
      total_supply: "1000000000000000", circulating_supply: "925000000000000",
      open_1h_usd: "0.1", open_24h_usd: "0.04",
      baselines_until_ms: (Math.floor(now / (5 * MINUTE)) + 1) * 5 * MINUTE,
    });
    assert.equal(orbit(await ok<HomeCoinsPage>(await discover("?mobile_market=1"), "home-coins-page"))?.live_inputs, undefined);
    assert.deepEqual(orbit(watchlist)?.mobile_market, expected);
    assert.deepEqual(orbit(followed)?.mobile_market, expected);
    // A cached legacy read cannot erase the requested minute or receive its new field.
    const short = "?window=1m&sort=trending&mobile_market=1&limit=50";
    const legacy = await ok<HomeCoinsPage>(await discover(short), "home-coins-page");
    assert.equal(orbit(legacy)?.mobile_market?.change_1m_bps, undefined);
    const cutoff = orbit(legacy)!.activity.from_ms;
    await admin.query("INSERT INTO blast_infra_fixture.native_coin_prices VALUES ($1, $2, '0.04', $3)", [orbitType, cutoff, cutoff - 10_000]);
    const minute = await ok<HomeCoinsPage>(await discover(short + "&minute_change=1"), "home-coins-page");
    assert.equal(orbit(minute)?.mobile_market?.change_1m_bps, 2500);
    assert.equal(orbit(minute)?.mobile_market?.change_1h_bps, -5000);
    assert.equal(orbit(await ok<HomeCoinsPage>(await discover(short), "home-coins-page"))?.mobile_market?.change_1m_bps, undefined);
    // The 5m and 6h boards carry their window's opening price, only for a page that asks for it.
    for (const [window, openUsd] of [["5m", "0.03"], ["6h", "0.02"]] as const) {
      const board = `?window=${window}&sort=trending&mobile_market=1&live_inputs=1&limit=50`;
      const unasked = await ok<HomeCoinsPage>(await discover(board), "home-coins-page");
      assert.equal(orbit(unasked)?.live_inputs?.open_window_usd, undefined, `${window} keeps an older tab's shape`);
      const from = orbit(unasked)!.activity.from_ms;
      await admin.query("INSERT INTO blast_infra_fixture.native_coin_prices VALUES ($1, $2, $3, $4)", [orbitType, from, openUsd, from - 10_000]);
      const asked = await ok<HomeCoinsPage>(await discover(`${board}&window_open=1`), "home-coins-page");
      assert.equal(orbit(asked)?.live_inputs?.open_window_usd, openUsd, `${window} opens at its own start`);
      assert.equal(orbit(asked)?.live_inputs?.open_1h_usd, "0.1", "the hour's open stays the hour's");
    }
    const hourBoard = await ok<HomeCoinsPage>(await discover("?window=1h&sort=trending&mobile_market=1&live_inputs=1&window_open=1&limit=50"), "home-coins-page");
    assert.equal(orbit(hourBoard)?.live_inputs?.open_window_usd, undefined, "the hour already has its open");
    // EMAN last traded 12 minutes before the hour and again inside it: the hour opens at that earlier price.
    assert.equal(enriched.coins.find((coin) => coin.presale_id === P.eman)?.mobile_market?.change_1h_bps, 10000);
    assert.equal(enriched.coins.find((coin) => coin.presale_id === P.crowd)?.mobile_market?.change_1h_bps, 0);
    assert.equal(orbit(await ok<HomeCoinsPage>(await discover(), "home-coins-page"))?.mobile_market, undefined);
    // Quiet for hours before the hour: the indexer's price at the hour's start opens it, for the figure and the stream.
    const emanType = coinOf(P.eman, "EMAN");
    await admin.query("DELETE FROM blast_infra_fixture.price_history WHERE coin_type = $1", [emanType]);
    await admin.query("INSERT INTO blast_infra_fixture.native_coin_prices VALUES ($1, $2, '0.05', $3)", [emanType, hourStart, hourStart - 3 * HOUR]);
    const quiet = await ok<HomeCoinsByIds>(await coins(`?presale=${P.eman}&mobile_market=1&live_inputs=1`), "home-coins-page");
    assert.deepEqual([quiet.coins[0]?.mobile_market?.change_1h_bps, quiet.coins[0]?.live_inputs?.open_1h_usd], [30000, "0.05"]);
  }, { cached: true }));

test("Home volume and Trending share a committed, full-window Cetus and Bluefin sum", { skip }, () =>
  withFixture(async ({ admin, discover, discoverInstance, coins, following, appHome, now, replicaPool }) => {
    const shadow = () => withTransaction(replicaPool, tx => readDiscoverShadow(tx.forModule("social"), { nowMs: now, hiddenKinds: [], terms }, 1), { isolationLevel: "REPEATABLE READ" });
    const joey = "0xbcd73dc8d774982c2da4e07cd1c6803ec29e128821d1ade9e9a7ce4975b44944::joey::JOEY";
    const bcat = "0x2d540c00977909b5481b33d014cd6c5b683015cdfa0b2ed19efe20f8b803b46c::bcat::BCAT";
    await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
      VALUES ($1,'Sui','SUI',9), ($2,'JOEY','JOEY',9), ($3,'BCAT','BCAT',6)`, [SUI, joey, bcat]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0), ($5,'launch',$5,$6,$7,'bluefin',$5,$4,40000,0)`,
    [hex("c001"), joey, `${hex("c")}::cetus::Venue`, SUI, hex("b001"), bcat, `${hex("b")}::bluefin::Venue`]);

    const dailyTrending = "?sort=trending&dex_volume=1&limit=2";
    const withoutView = await ok<HomeCoinsPage>(await discover(dailyTrending), "home-coins-page");
    assert.deepEqual(symbols(withoutView.coins), ["CROWD", "ORBIT"]);
    assert.equal(withoutView.coins[0]?.dex_volume, undefined);

    await admin.query(`DROP VIEW chain_read_v1.dex_swap_volume;
    DROP TABLE blast_infra_fixture.dex_swap_volume;
    CREATE TABLE blast_infra_fixture.dex_swap_volume (
      coin_type text NOT NULL, venue text NOT NULL, timestamp_ms bigint NOT NULL, checkpoint bigint NOT NULL, usd_value numeric,
      tx_slot bigint NOT NULL DEFAULT 0, event_slot bigint NOT NULL DEFAULT 0
    );
    CREATE TABLE blast_infra_fixture.dex_swap_volume_coverage (checkpoint bigint NOT NULL, started_at_ms bigint NOT NULL);
    CREATE VIEW chain_read_v1.dex_swap_volume AS SELECT * FROM blast_infra_fixture.dex_swap_volume;
    CREATE VIEW chain_read_v1.dex_swap_volume_coverage AS SELECT * FROM blast_infra_fixture.dex_swap_volume_coverage;
    GRANT SELECT ON chain_read_v1.dex_swap_volume, chain_read_v1.dex_swap_volume_coverage TO blast_replica, blast_web`);
    const marketCheckpoint = checkpoint - 1;
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_coverage VALUES ($1, $2)", [marketCheckpoint, now - 2 * HOUR]);
    // JOEY's two Cetus pools moved 21,596,586 and 22,282,147 SUI atoms (5BaUtNBpxJG7GMSQCTM3kA5BoMRLV9BVDHR2mHksdoTN).
    // The BCAT Bluefin sell moved 773,101,637 SUI atoms (vLRFNKrULJy99JTzC9oXT3hfqSdiGQpsPVcUooEDW32). This fixture uses $1 per SUI.
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
      ($1,'cetus',$4,$7,'0.021596586'), ($1,'cetus',$4,$7,'0.022282147'),
      ($1,'bluefin',$4,$7,NULL), ($2,'bluefin',$5,$7,'0.773101637'),
      ($3,'cetus',$4,$7,'0.004'), ($3,'bluefin',$4,$7,'0.007'),
      ($1,'cetus',$4,$8,'99999'), ($1,'cetus',$6,$7,'99999')`,
    // The window counts whole minutes, from the first minute start at or after the clock less 24 h. This row opens the window
    // of a clock one minute back (the market-lag case below), so it sits one minute before the window of a clock at `now`.
    [joey, bcat, coinOf(P.orbit, "ORBIT"), now, now - 2 * HOUR, Math.ceil((now - MINUTE - DAY) / MINUTE) * MINUTE, marketCheckpoint, marketCheckpoint + 1]);

    const pending = await ok<HomeCoinsPage>(await discover(dailyTrending), "home-coins-page");
    assert.deepEqual(pending.coins, withoutView.coins);
    const hour = await ok<HomeCoinsPage>(await discover(`${dailyTrending}&window=1h`), "home-coins-page");
    assert.deepEqual(symbols(hour.coins), ["JOEY", "ORBIT"]);
    // Coverage began 2 h ago: the day has no count yet, but the hour is covered and counted.
    const coveredHour = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_hour=1&limit=2"), "home-coins-page");
    const orbitHour = coveredHour.coins.find((coin) => coin.symbol === "ORBIT");
    assert.equal(orbitHour?.dex_swaps, undefined, "the day is not covered");
    assert.equal(orbitHour?.dex_swaps_1h?.count, 2, "the hour is");
    assert.equal(orbitHour?.dex_swaps_1h?.to_ms, now, "cut at the read's DEX clock");

    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_coverage SET started_at_ms = $1", [now - DAY]);
    const daily = await ok<HomeCoinsPage>(await discover(dailyTrending), "home-coins-page");
    assert.deepEqual(symbols(daily.coins), ["BCAT", "JOEY"]);
    const joeyVolume = { usd: "0.043878733", usd_complete: false, venues: {
      cetus: { usd: "0.043878733", usd_complete: true }, bluefin: { usd: null, usd_complete: false },
    } };
    assert.deepEqual(daily.coins.map((coin) => coin.dex_volume), [{
      usd: "0.773101637", usd_complete: true, venues: {
        cetus: { usd: "0", usd_complete: true }, bluefin: { usd: "0.773101637", usd_complete: true },
      },
    }, joeyVolume]);
    assert.ok(daily.coins.every((coin) => coin.dex_swaps === undefined), "old tabs keep their strict response shape");
    const dayWithCounts = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&limit=2"), "home-coins-page");
    const expectedCount = (count: number | null, toMs = now) => ({ scope: "cetus_bluefin", count, market_checkpoint: marketCheckpoint, to_ms: toMs });
    assert.deepEqual(dayWithCounts.coins.map((coin) => coin.dex_swaps), [expectedCount(1), expectedCount(3)],
      "unpriced Bluefin swaps count once while uncommitted and out-of-window swaps are excluded");
    assert.ok(dayWithCounts.coins.every((coin) => coin.dex_swaps_1h === undefined && coin.volume_5m === undefined), "a tab that did not ask keeps its strict shape");
    // The last five minutes beside the day: BCAT's one sell was two hours ago, so its five minutes are a counted zero.
    const recentVolume = (usd: string, complete: boolean) => ({ usd, usd_complete: complete, market_checkpoint: marketCheckpoint, as_of_ms: now });
    const dayWithRecent = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&recent_volume=1&limit=2"), "home-coins-page");
    assert.deepEqual(dayWithRecent.coins.map((coin) => coin.volume_5m), [recentVolume("0", true), recentVolume("0.043878733", false)]);
    boundedTimeouts.length = 0;
    boundedReads.count = 0;
    boundedStarts.length = 0;
    const dayWithHour = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_hour=1&limit=2"), "home-coins-page");
    assert.deepEqual([...new Set(boundedTimeouts)], [`${HOUR_COUNT_STATEMENT_TIMEOUT_MS}ms`], "the hour count runs under the database's statement timeout");
    assert.deepEqual(boundedStarts, [true], "a queued hour count gives up at the page's budget");
    assert.ok(boundedReads.count >= 1, "the hour count ran on the bounded transaction's connection");
    // A read whose start budget has lapsed never takes a connection or runs.
    let started = false;
    const labelledLapse = (error: Error) => error instanceof BudgetLapsed && error.message.startsWith("test.home.bounded_read:");
    await assert.rejects(realBoundedReadFor(replicaPool)(HOUR_COUNT_STATEMENT_TIMEOUT_MS, async () => { started = true; }, AbortSignal.abort()),
      labelledLapse);
    assert.equal(started, false, "a count past its budget never starts");
    // A budget that lapses while the read runs never cuts it: the read finishes and its connection is pooled.
    const boundedRead = realBoundedReadFor(replicaPool);
    const connections = replicaPool.totalCount;
    const midRead = new AbortController();
    assert.equal(await boundedRead(HOUR_COUNT_STATEMENT_TIMEOUT_MS, async (db) => {
      midRead.abort(new BudgetLapsed("lapsed mid-read"));
      return (await db.read<{ one: number }>("SELECT 1 AS one")).rows[0]!.one;
    }, midRead.signal), 1, "a running count finishes after its budget lapses");
    // One that lapses while its BEGIN is under way, before its read starts, rolls back and pools the connection.
    const atBegin = new AbortController();
    let abortedOn: unknown;
    replicaPool.once("acquire", (client: { query: (...args: unknown[]) => unknown }) => {
      client.query = (...args: unknown[]) => {
        delete (client as { query?: unknown }).query;
        abortedOn = args[0];
        atBegin.abort(new BudgetLapsed("lapsed at BEGIN"));
        return client.query(...args);
      };
    });
    let ranAfterBegin = false;
    await assert.rejects(boundedRead(HOUR_COUNT_STATEMENT_TIMEOUT_MS, async () => { ranAfterBegin = true; }, atBegin.signal),
      labelledLapse);
    assert.match(String(abortedOn), /^BEGIN/, "the budget lapsed on this read's BEGIN");
    assert.equal(ranAfterBegin, false, "a count whose budget lapsed during BEGIN never reads");
    assert.equal(replicaPool.totalCount, connections, "neither lapse destroys a connection");
    assert.deepEqual(dayWithHour.coins.map((coin) => coin.dex_swaps_1h), [expectedCount(0), expectedCount(3)],
      "a day read counts the last hour too: BCAT's only swap was two hours ago");
    // The five-minute volume is optional: one that fails, or that never answers, costs a page that figure alone.
    let recentReads = 0;
    const discoverWithRecent = (before: () => Promise<void>) => discoverInstance({ boundedRead: (timeoutMs, read, startBy) => boundedRead(timeoutMs, (db) => read({
      read: async (...args: Parameters<typeof db.read>) => {
        // The volume query's second value is its window's first minute.
        if (Number(args[1]?.[1]) > now - 10 * MINUTE) {
          recentReads += 1;
          await before();
        }
        return db.read(...args);
      },
    }), startBy) });
    const recentAndHour = "?sort=trending&dex_swaps=1&dex_hour=1&recent_volume=1";
    const failing = discoverWithRecent(() => Promise.reject(new Error("the five-minute read failed")));
    const withoutRecent = await ok<HomeCoinsPage>(await failing(`${recentAndHour}&limit=2`), "home-coins-page");
    assert.deepEqual(withoutRecent.coins.map((coin) => [coin.volume_5m, coin.dex_swaps_1h]), [[undefined, expectedCount(0)], [undefined, expectedCount(3)]]);
    assert.equal(recentReads, 1);
    // One such read at a time: a second page waits out its budget behind a held one, and the next page after it has the figure.
    const held = Promise.withResolvers<void>();
    const slow = discoverWithRecent(() => held.promise);
    const pages = await Promise.all(["2", "3"].map(async (limit) => ok<HomeCoinsPage>(await slow(`${recentAndHour}&limit=${limit}`), "home-coins-page")));
    assert.deepEqual(pages.map((page) => page.coins.some((coin) => coin.volume_5m !== undefined)), [false, false]);
    assert.equal(recentReads, 2, "the second page never started a read of its own");
    held.resolve();
    const afterHeld = await ok<HomeCoinsPage>(await slow(`${recentAndHour}&limit=4`), "home-coins-page");
    assert.deepEqual(afterHeld.coins.slice(0, 2).map((coin) => coin.volume_5m), [recentVolume("0", true), recentVolume("0.043878733", false)]);
    const hourWithCounts = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_hour=1&limit=2&window=1h"), "home-coins-page");
    assert.ok(hourWithCounts.coins.every((coin) => coin.dex_swaps_1h === undefined), "an hour read has its own count");
    assert.deepEqual((await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_sides=1&limit=2"), "home-coins-page")).coins.map((coin) => coin.dex_swaps),
      [expectedCount(1), expectedCount(3)], "a view without trade_side carries no split");
    // Before the swaps carry a direction, a coin past its curve takes its net from its classified trades; with none
    // while the DEX counted swaps, its net is unknown, never a zero that would claim a quiet window.
    const unsided = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&trader_stats=1&limit=2"), "home-coins-page");
    assert.deepEqual(unsided.coins.map((coin) => [coin.symbol, coin.trader_stats?.net_usd]), [["BCAT", null], ["JOEY", null]]);
    await admin.query(`ALTER TABLE blast_infra_fixture.dex_swap_volume ADD COLUMN trade_side text;
      CREATE OR REPLACE VIEW chain_read_v1.dex_swap_volume AS SELECT * FROM blast_infra_fixture.dex_swap_volume`);
    await admin.query(`UPDATE blast_infra_fixture.dex_swap_volume
      SET trade_side = CASE WHEN venue = 'cetus' THEN 'buy' ELSE 'sell' END
      WHERE coin_type IN ($1, $2) OR (coin_type = $3 AND usd_value IS NOT NULL)`,
    [bcat, coinOf(P.orbit, "ORBIT"), joey]);
    const sides = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_sides=1&limit=2"), "home-coins-page");
    assert.deepEqual(sides.coins.map((coin) => coin.dex_swaps), [
      { ...expectedCount(1), sides: { buys: 0, sells: 1 } }, expectedCount(3),
    ], "a legacy unknown swap preserves its count and suppresses the split");
    assert.ok(sides.coins.every((coin) => coin.trader_stats === undefined), "a tab that did not ask keeps its strict shape");
    const stats = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_sides=1&trader_stats=1&limit=2"), "home-coins-page");
    // No launcher and no indexed holders: no dev, Top 10 untracked. BCAT's one priced Bluefin sell is its net; JOEY's unsided swap leaves its net unknown.
    assert.deepEqual(stats.coins.map((coin) => [coin.symbol, coin.trader_stats && { ...coin.trader_stats, net_as_of_ms: undefined }]), [
      ["BCAT", { top10_bps: null, dev: null, net_usd: "-0.77", net_as_of_ms: undefined }],
      ["JOEY", { top10_bps: null, dev: null, net_usd: null, net_as_of_ms: undefined }],
    ]);
    // A swap-sided net is counted to the DEX clock; an unknown one has no time.
    assert.deepEqual(stats.coins.map((coin) => coin.trader_stats?.net_as_of_ms), [stats.coins[0]?.dex_swaps?.to_ms, null]);
    // Trending's other windows read the same figures over their own span. JOEY's swaps are at the clock, in every window;
    // BCAT's one sell was two hours ago, so 6h counts and nets it while 1m and 5m count no trade and net a known zero.
    const flags = "sort=trending&dex_volume=1&dex_swaps=1&dex_sides=1&trader_stats=1&limit=50";
    for (const [window, bcatCount, bcatNet, bcatUsd] of [["1m", 0, "0.00", "0"], ["5m", 0, "0.00", "0"], ["6h", 1, "-0.77", "0.773101637"]] as const) {
      const page = await ok<HomeCoinsPage>(await discover(`?window=${window}&${flags}`), "home-coins-page");
      assert.equal(page.window, window);
      const bySymbol = (symbol: string) => page.coins.find((coin) => coin.symbol === symbol);
      assert.equal(page.coins.every((coin) => coin.activity.window === window), true, window);
      assert.deepEqual([bySymbol("JOEY")?.dex_volume, bySymbol("JOEY")?.dex_swaps?.count, bySymbol("JOEY")?.trader_stats?.net_usd], [joeyVolume, 3, null], window);
      assert.deepEqual([bySymbol("BCAT")?.dex_volume?.usd, bySymbol("BCAT")?.dex_swaps?.count, bySymbol("BCAT")?.trader_stats?.net_usd], [bcatUsd, bcatCount, bcatNet], window);
    }
    // Read by id with the same flags (the Following filter's rows), a coin carries the figures of its Trending row.
    const byIds = await ok<HomeCoinsByIds>(await coins(`?${stats.coins.map((coin) => `presale=${encodeURIComponent(coin.presale_id ?? coin.coin_type)}`).join("&")}&dex_swaps=1&dex_sides=1&trader_stats=1`), "home-coins-page");
    assert.deepEqual(byIds.coins.map((coin) => [coin.symbol, coin.dex_swaps, coin.trader_stats]), stats.coins.map((coin) => [coin.symbol, coin.dex_swaps, coin.trader_stats]));
    // Once blast-infra writes a coin's pool minutes with their buy side, its net is every pool's bought less sold
    // quote at the quote's price ($3.50 a SUI here): JOEY's curve before it graduated and its Cetus pool since.
    // BCAT, with no pool written, keeps its swap-sided net.
    const joeyPools = [`blast_curve:${hex("c0010")}`, `cetus:${hex("c001")}`];
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms)
      VALUES ($1,'blast_curve',$3,$4,'migrated',39000,$5), ($2,'cetus',$3,$4,'live',40000,$5)`, [...joeyPools, joey, SUI, now - 3 * DAY]);
    const minuteOf = (at: number) => Math.floor(at / MINUTE) * MINUTE;
    await admin.query(`INSERT INTO blast_infra_fixture.pool_activity_sides VALUES
      ($1,$3,'2000000000','2000000000'), ($2,$4,'1000000000','0'), ($2,$5,'50000000000','0')`,
    // 2 SUI bought on the curve three hours ago, 1 SUI sold on Cetus ten minutes ago, and a stale slot from the ring's last lap.
    [...joeyPools, minuteOf(now - 3 * HOUR), minuteOf(now - 10 * MINUTE), minuteOf(now - DAY - 30 * MINUTE)]);
    const pooled = async (window: string) => (await ok<HomeCoinsPage>(await discover(`?sort=trending&dex_swaps=1&dex_sides=1&trader_stats=1&limit=2&window=${window}`), "home-coins-page"))
      .coins.map((coin) => [coin.symbol, coin.trader_stats?.net_usd, typeof coin.trader_stats?.net_as_of_ms]);
    assert.deepEqual(await pooled("24h"), [["BCAT", "-0.77", "number"], ["JOEY", "3.50", "number"]], "both pools; the stale slot adds nothing");
    assert.deepEqual((await pooled("1h")).find(([symbol]) => symbol === "JOEY"), ["JOEY", "-3.50", "number"], "the hour holds only the Cetus sell");
    // A 4 SUI buy on Cetus in the clock's minute. 5m reads it from the pool sides; 1m never reads the sides (a per-minute ring
    // cannot count 1m's 10 s slices), so its net is the per-trade one: unknown for JOEY, whose unsided swap leaves it open.
    await admin.query("INSERT INTO blast_infra_fixture.pool_activity_sides VALUES ($1,$2,'4000000000','4000000000')", [joeyPools[1], minuteOf(now)]);
    assert.deepEqual((await pooled("5m")).find(([symbol]) => symbol === "JOEY"), ["JOEY", "14.00", "number"], "5m takes the pool sides");
    assert.deepEqual((await pooled("1m")).find(([symbol]) => symbol === "JOEY"), ["JOEY", null, "object"], "1m takes the per-trade net, not the minute ring");
    // BLAST_HOME_NET_FROM_SIDES=0 (a blast-infra writer rolled back below 4b54d4b): the per-trade net again, JOEY's unknown.
    const killed = await ok<HomeCoinsPage>(await discoverInstance({ netFromSides: false })("?sort=trending&dex_swaps=1&dex_sides=1&trader_stats=1&limit=2"), "home-coins-page");
    assert.deepEqual(killed.coins.map((coin) => [coin.symbol, coin.trader_stats?.net_usd]), [["BCAT", "-0.77"], ["JOEY", null]]);
    await admin.query("DELETE FROM pools WHERE pool_key = ANY($1)", [joeyPools]);
    assert.deepEqual((await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&limit=2"), "home-coins-page")).coins.map((coin) => coin.dex_swaps),
      [expectedCount(1), expectedCount(3)], "a reader without dex_sides keeps the count alone");
    const legacyLanes = await ok<AppHome>(await appHome("?window=24h"), "app-home");
    assert.ok(Object.values(legacyLanes.columns).flat().every((coin) => coin.dex_swaps === undefined));
    const lanes = await ok<AppHome>(await appHome("?window=24h&dex_swaps=1"), "app-home");
    const migratedOrbit = lanes.columns.graduated.find((coin) => coin.symbol === "ORBIT");
    assert.deepEqual(migratedOrbit?.dex_swaps, expectedCount(2), "app Home readers without dex_sides get the count alone");
    const lanesWithSides = await ok<AppHome>(await appHome("?window=24h&dex_swaps=1&dex_sides=1"), "app-home");
    assert.deepEqual(lanesWithSides.columns.graduated.find((coin) => coin.symbol === "ORBIT")?.dex_swaps,
      { ...expectedCount(2), sides: { buys: 1, sells: 1 } }, "graduated rows carry their verified split");
    const live = await ok<AppHome>(await appHome("?window=24h&dex_swaps=1&dex_sides=1&live_metrics=1"), "app-home");
    const orbitLive = live.columns.graduated.find((coin) => coin.symbol === "ORBIT");
    assert.deepEqual(orbitLive?.dex_swaps, { ...expectedCount(2), sides: { buys: 1, sells: 1 } });
    assert.deepEqual(orbitLive?.volume_5m, { usd: "0.011", usd_complete: true, market_checkpoint: marketCheckpoint, as_of_ms: now });
    assert.equal(migratedOrbit?.volume_5m, undefined);
    // "Last trade" counts the pool's swaps, which the activity tape does not hold: JOEY's are at the clock, BCAT's was two hours ago.
    const tradedWithin = async (seconds: number) => {
      const page = await ok<AppHome>(await appHome(`?window=24h&graduated_trade_seconds=${seconds}`), "app-home");
      return new Map(page.columns.graduated.map((coin) => [coin.symbol, coin.last_trade_ms]));
    };
    const [minute, hours] = [await tradedWithin(60), await tradedWithin(3 * 3_600)];
    assert.deepEqual([minute.get("JOEY"), minute.has("BCAT")], [now, false]);
    assert.deepEqual([hours.has("JOEY"), hours.get("BCAT")], [true, now - 2 * HOUR]);
    for (const query of ["?window=24h&dex_sides=1", "?window=24h&dex_swaps=0", "?window=24h&dex_swaps=1&dex_swaps=1", "?window=24h&live_metrics=0", "?window=24h&new_min_cap=-1"]) {
      assert.equal((await appHome(query)).status, 400, query);
    }
    assert.ok(daily.next_cursor);
    const next = await ok<HomeCoinsPage>(await discover(`${dailyTrending}&cursor=${encodeURIComponent(daily.next_cursor)}`), "home-coins-page");
    assert.equal(next.coins[0]?.symbol, "ORBIT");
    assert.equal(next.coins[0]?.dex_volume?.usd, "0.011");
    for (const sort of ["trending", "relevant"]) {
      const all = await ok<HomeCoinsPage>(await discover(`?sort=${sort}&dex_volume=1&limit=50`), "home-coins-page");
      assert.deepEqual(all.coins.filter((coin) => TRACKED_SYMBOLS.includes(coin.symbol)).map((coin) => [coin.symbol, coin.dex_volume]),
        TRACKED_SYMBOLS.map((symbol) => [symbol, undefined]));
    }
    assert.equal((await ok<HomeCoinsPage>(await discover("?sort=trending"), "home-coins-page")).coins[0]?.dex_volume, undefined);
    assert.equal((await ok<HomeCoinsPage>(await discover(dailyTrending, { trades: false }), "home-coins-page")).coins[0]?.dex_volume, undefined);

    const watchlist = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(joey)}&dex_volume=1`), "home-coins-page");
    assert.deepEqual(watchlist.coins[0]?.dex_volume, joeyVolume);
    // Its curve's trades in the window count with its swaps (the volume does not drop at graduation); a DEX trade's tape row
    // is that swap's, never counted twice, and a curve trade before the window's first minute is out.
    await admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,quote_type,quote_amount,coin_amount,usd_value,venue)
      VALUES ($1,9001,4294967295,0,$2,'curve','trade_buy','market',$4,$4,$3,$5,1,1,'1.5','blast_curve'),
        ($1,9002,4294967295,0,$2,'swap','trade_sell','market',$4,$4,$3,$5,1,1,'7','cetus'),
        ($1,9003,4294967295,0,$6,'old','trade_buy','market',$4,$4,$3,$5,1,1,'7','blast_curve')`,
    [marketCheckpoint, now, joey, hex("a11"), SUI, now - DAY - MINUTE]);
    const withCurve = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(joey)}&dex_volume=1`), "home-coins-page");
    assert.deepEqual(withCurve.coins[0]?.dex_volume, { ...joeyVolume, usd: "1.543878733" });
    // The count is every trade, as the volume is: JOEY's three swaps plus its curve trade, never the out-of-window one.
    const hourTrades = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&window=1h&limit=50"), "home-coins-page");
    assert.equal(hourTrades.coins.find((coin) => coin.coin_type === joey)?.dex_swaps?.count, 4);
    await admin.query("DELETE FROM blast_infra_fixture.activity WHERE checkpoint = $1 AND tx_slot IN (9001, 9002, 9003)", [marketCheckpoint]);
    const followed = await ok<HomeFollowingResponse>(await following("ben", { mode: "coins", window: "24h" }, "?dex_volume=1"), "home-following-response", "private, no-store");
    assert.equal(followed.mode, "coins");
    assert.equal(followed.coins.find((coin) => coin.symbol === "ORBIT")?.dex_volume?.usd, "0.011");

    const solo = indexedPoolCoin(listedType("SOLO"))!;
    const visor = indexedPoolCoin(listedType("Visor"))!;
    await admin.query(`CREATE TABLE blast_infra_fixture.dex_swap_volume_tracked_coverage
      (checkpoint bigint NOT NULL, started_at_ms bigint NOT NULL);
    CREATE VIEW chain_read_v1.dex_swap_volume_tracked_coverage AS SELECT * FROM blast_infra_fixture.dex_swap_volume_tracked_coverage;
    GRANT SELECT ON chain_read_v1.dex_swap_volume_tracked_coverage TO blast_replica, blast_web`);
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_tracked_coverage VALUES ($1, $2)", [marketCheckpoint, now - 2 * HOUR]);
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
      ($1,'cetus',$2,$3,'2.75'), ($1,'bluefin',$2,$3,'0.25'), ($1,'bluefin',$2,$3,NULL)`, [solo.coinType, now, marketCheckpoint]);
    const partial = await ok<HomeCoinsPage>(await discover(`${dailyTrending}&dex_swaps=1`), "home-coins-page");
    assert.equal(partial.coins[0]?.coin_type, solo.coinType);
    assert.deepEqual(partial.coins[0]?.dex_swaps, expectedCount(null), "a tracked coin's partial coverage has no count");
    assert.deepEqual(partial.coins[0]?.dex_volume, { usd: "3", usd_complete: false, venues: {
      cetus: { usd: "2.75", usd_complete: false }, bluefin: { usd: "0.25", usd_complete: false },
    } });
    const trackedIds = `?presale=${encodeURIComponent(solo.coinType)}&presale=${encodeURIComponent(visor.coinType)}&dex_volume=1`;
    const uncovered = await ok<HomeCoinsByIds>(await coins(trackedIds), "home-coins-page");
    assert.deepEqual([uncovered.coins[1]?.dex_volume?.usd, uncovered.coins[1]?.dex_volume?.usd_complete], [null, false]);
    const covered = await ok<HomeCoinsByIds>(await coins(`${trackedIds}&window=1h`), "home-coins-page");
    assert.deepEqual(covered.coins[0]?.dex_volume, { usd: "3", usd_complete: false, venues: {
      cetus: { usd: "2.75", usd_complete: true }, bluefin: { usd: "0.25", usd_complete: false },
    } });
    assert.deepEqual([covered.coins[1]?.dex_volume?.usd, covered.coins[1]?.dex_volume?.usd_complete], ["0", true]);

    const bitcoin = indexedPoolCoin(listedType("vaultBTC"))!;
    const bitcoinVolume = async (window = "24h") => {
      const byId = await ok<HomeCoinsByIds>(await coins(`${trackedIds}&presale=${encodeURIComponent(bitcoin.coinType)}&window=${window}`), "home-coins-page");
      return byId.coins.find((coin) => coin.coin_type === bitcoin.coinType)?.dex_volume;
    };
    assert.equal(await bitcoinVolume(), undefined, "older shared coverage does not count for a coin with its own start");
    await admin.query(`CREATE TABLE blast_infra_fixture.dex_swap_volume_coin_coverage
      (coin_type text PRIMARY KEY, checkpoint bigint NOT NULL, started_at_ms bigint NOT NULL);
    CREATE VIEW chain_read_v1.dex_swap_volume_coin_coverage AS SELECT * FROM blast_infra_fixture.dex_swap_volume_coin_coverage;
    GRANT SELECT ON chain_read_v1.dex_swap_volume_coin_coverage TO blast_replica, blast_web`);
    assert.equal(await bitcoinVolume(), undefined, "the current writer has yet to reach the coin");
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_coin_coverage VALUES ($1, $2, $3)", [bitcoin.coinType, marketCheckpoint, now - 2 * HOUR]);
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES ($1,'bluefin',$2,$3,'31')`, [bitcoin.coinType, now, marketCheckpoint]);
    assert.deepEqual(await bitcoinVolume(), { usd: "31", usd_complete: false, venues: {
      cetus: { usd: null, usd_complete: false }, bluefin: { usd: "31", usd_complete: false },
    } });
    assert.deepEqual(await bitcoinVolume("1h"), { usd: "31", usd_complete: true, venues: {
      cetus: { usd: "0", usd_complete: true }, bluefin: { usd: "31", usd_complete: true },
    } });
    await admin.query("DELETE FROM blast_infra_fixture.dex_swap_volume WHERE coin_type=$1", [bitcoin.coinType]);
    await admin.query("DROP VIEW chain_read_v1.dex_swap_volume_coin_coverage");

    // The rank counts the last 24 hours, so its tracked swaps are covered once coverage starts a day back.
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET started_at_ms=$1", [now - DAY]);
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume SET trade_side = CASE WHEN venue = 'cetus' THEN 'buy' ELSE 'sell' END WHERE coin_type = $1", [solo.coinType]);
    const coveredRank = await shadow();
    const dexOrbit = coveredRank.rows.find(row => row.key === P.orbit);
    assert.deepEqual([dexOrbit?.volume_source, dexOrbit?.volume_usd], ["dex_volume", "0.011"]);
    const physical = coveredRank.rows.find(row => row.coin_type === solo.coinType);
    assert.deepEqual([physical?.trade_scope, physical?.trades, physical?.traders, physical?.volume_usd, physical?.volume_complete],
      ["cetus_bluefin", 3, null, "3", false], "unpriced physical swaps count without inventing their traders");
    assert.deepEqual(physical?.trade_sides, { buys: 1, sells: 2 }, "an unpriced swap with a known direction counts in the split");
    const quietDex = coveredRank.rows.find(row => row.trade_scope === "cetus_bluefin" && row.trades === 0);
    assert.equal(quietDex?.traders, 0);
    assert.deepEqual(quietDex?.trade_sides, { buys: 0, sells: 0 });
    // The rank feed and an ordinary request keep their idle tail. The HTTP opt-in
    // removes only covered zero counts before pagination, even on a shared base.
    const cached = discoverInstance({ caches: {
      discover: createReadCache<HomeCoinsPage>(10_000, 8, () => now),
      discoverBase: createReadCache<HomeDiscoverBase>(10_000, 2, () => now),
    } });
    const dailyQuery = "?sort=trending&presales=1&dex_swaps=1&ranked=1";
    const readDay = async (suffix: string) => ok<HomeCoinsPage>(await cached(dailyQuery + suffix), "home-coins-page");
    const legacy = await readDay("&limit=50");
    assert.ok(legacy.coins.some(coin => coin.dex_swaps?.count === 0));
    const community = await readDay("&limit=50&community_only=1");
    assert.ok(legacy.coins.some(coin => coin.coin_type === bitcoin.coinType));
    const excluded = new Set<string>(TRACKED.filter(c => c.category !== "Community" && c.category !== "Legacy" && !c.verifiedCommunity).map(c => c.coinType));
    const expected = legacy.coins.filter(coin => !excluded.has(coin.coin_type));
    assert.deepEqual(community.coins, expected);
    assert.ok(community.total < legacy.total && community.total === expected.length);
    assert.ok(community.coins.some(coin => coin.coin_type === solo.coinType));
    const size = 3;
    let cursor = "";
    for (let offset = 0; offset < expected.length; offset += size) {
      const result = await readDay(`&community_only=1&limit=${size}${cursor}`);
      assert.deepEqual(result.coins, expected.slice(offset, offset + size));
      assert.equal(result.pages, Math.ceil(expected.length / size));
      assert.equal(result.ranked, community.ranked);
      assert.equal(result.total, community.total);
      assert.equal(!!result.next_cursor, offset + size < expected.length);
      cursor = `&cursor=${encodeURIComponent(result.next_cursor ?? "")}`;
    }
    const combined = await readDay("&limit=50&hide_zero_trades=1&community_only=1");
    assert.deepEqual(combined.coins, expected.filter(coin => coin.dex_swaps?.count !== 0));
    const filtered = await readDay("&limit=50&hide_zero_trades=1");
    assert.ok(filtered.total < legacy.total);
    assert.ok(filtered.coins.every(coin => coin.dex_swaps?.count !== 0));
    assert.equal(filtered.coins.find(coin => coin.coin_type === solo.coinType)?.dex_swaps?.count, 3);
    const first = await readDay("&limit=2&hide_zero_trades=1");
    assert.equal(first.pages, Math.ceil(filtered.total / 2));
    assert.equal(first.ranked, filtered.ranked);
    assert.ok(first.next_cursor);
    const nextFiltered = await readDay(`&limit=2&hide_zero_trades=1&cursor=${encodeURIComponent(first.next_cursor)}`);
    assert.deepEqual(symbols([...first.coins, ...nextFiltered.coins]), symbols(filtered.coins.slice(0, 4)));
    assert.deepEqual(await readDay("&limit=50"), legacy);
    // A quiet day never hides a coin that paid for a spot in it. A major cannot buy one (`promotionEligibility`).
    const idle = expected.findLast(coin => coin.dex_swaps?.count === 0)!;
    await admin.query(`INSERT INTO mission_control_promoted_coin
        (coin_key,buyer_address,amount_mist,price_version,hours,state,digest,started_at,ends_at)
      VALUES ($1,$2,1000000000,'2026-12-11',24,'paid',$3,to_timestamp($4/1000.0),to_timestamp($5/1000.0))`,
    [idle.presale_id ?? idle.coin_type, W.anon, "8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", now - HOUR, now + HOUR]);
    process.env.BLAST_PROMOTED_SPOTS_READ = "1";
    try {
      const list = "&limit=50&hide_zero_trades=1&community_only=1&presales=1";
      const organic = await readDay(list);
      const paid = await readDay(list + "&promoted=1");
      assert.deepEqual(symbols(paid.coins), symbols(organic.coins).toSpliced(1, 0, idle.symbol));
      assert.deepEqual(await readDay(list), organic, "its own cache entries");
      const eligible = (coinKey: string) => withTransaction(replicaPool, (tx) => promotionEligibility(tx.forModule("social"), coinKey, now));
      assert.equal(await eligible(idle.presale_id ?? idle.coin_type), null);
      assert.equal(await eligible(bitcoin.coinType), "coin_not_eligible");
      assert.equal(await eligible(hex("dead")), "unknown_coin");
    } finally {
      delete process.env.BLAST_PROMOTED_SPOTS_READ;
    }
    await admin.query("DELETE FROM mission_control_promoted_coin");
    // Fails if the swap count reads the last hour: a swap two hours back is inside Home's 24 hours.
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume VALUES ($1,'cetus',$2,$3,NULL)", [solo.coinType, now - 2 * HOUR, marketCheckpoint]);
    assert.equal((await shadow()).rows.find(row => row.coin_type === solo.coinType)?.trades, 4);
    await admin.query("DELETE FROM blast_infra_fixture.dex_swap_volume WHERE coin_type=$1 AND timestamp_ms=$2", [solo.coinType, now - 2 * HOUR]);
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET started_at_ms=$1", [now - MINUTE]);
    const shortRead = await ok<HomeCoinsPage>(await discover(dailyQuery + "&limit=50&hide_zero_trades=1"), "home-coins-page");
    assert.equal(shortRead.coins.find(coin => coin.coin_type === solo.coinType)?.dex_swaps?.count, null, "incomplete coverage stays unknown");
    const incomplete = (await shadow()).rows.find(row => row.coin_type === solo.coinType);
    assert.deepEqual([incomplete?.trades, incomplete?.traders, incomplete?.volume_usd, incomplete?.volume_complete], [null, null, "3", false]);
    assert.equal(incomplete?.trade_sides, undefined);
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET started_at_ms=$1", [now - 2 * HOUR]);

    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET checkpoint = checkpoint - 1");
    const trackedLag = await ok<HomeCoinsByIds>(await coins(trackedIds), "home-coins-page");
    assert.equal(trackedLag.coins[0]?.dex_volume, undefined);

    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_coverage SET checkpoint = checkpoint - 1");
    const fallback = (await shadow()).rows.find(row => row.key === P.orbit);
    assert.equal(fallback?.volume_source, "activity");
    assert.ok(fallback?.volume_usd && compareDecimal(fallback.volume_usd, "0.011") > 0);
    assert.equal(fallback.trades, null);
    const lagging = await ok<HomeCoinsPage>(await discover(dailyTrending), "home-coins-page");
    assert.deepEqual(lagging.coins, withoutView.coins);

    // A presale watermark ahead of market cannot shorten the DEX window
    // or admit rows after the committed market clock. Activity keeps its own cut.
    await admin.query("UPDATE watermarks SET timestamp_ms_hi_inclusive = $1 WHERE pipeline = 'market'", [now - MINUTE]);
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_coverage SET checkpoint = $1, started_at_ms = $2", [marketCheckpoint, now - DAY - MINUTE]);
    const marketLag = await ok<HomeCoinsPage>(await discover(`${dailyTrending}&dex_swaps=1`), "home-coins-page");
    assert.deepEqual(symbols(marketLag.coins), ["JOEY", "BCAT"]);
    assert.deepEqual(marketLag.coins[0]?.dex_swaps, expectedCount(1, now - MINUTE));
    assert.deepEqual([marketLag.coins[0]?.dex_volume?.usd, marketLag.coins[0]?.activity.to_ms], ["99999", now]);

    // A catalog coin with a native pool keeps its proven native volume through the rollout.
    const oldie = indexedPoolCoin(listedType("OLDIE"))!;
    await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
      VALUES ($1,'Oldie','OLDIE',9)`, [oldie.coinType]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0)`,
    [hex("c002"), oldie.coinType, `${hex("c")}::cetus::Venue`, SUI]);
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
      ($1,'cetus',$2,$3,'1.25')`, [oldie.coinType, now - MINUTE, marketCheckpoint]);
    const oldieVolume = async () => {
      const page = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(oldie.coinType)}&dex_volume=1`), "home-coins-page");
      return page.coins[0]?.dex_volume;
    };
    const nativeVolume = { usd: "1.25", usd_complete: true, venues: {
      cetus: { usd: "1.25", usd_complete: true }, bluefin: { usd: "0", usd_complete: true },
    } };
    assert.deepEqual(await oldieVolume(), nativeVolume);
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET checkpoint = $1", [marketCheckpoint]);
    assert.deepEqual(await oldieVolume(), nativeVolume);
    await admin.query("DROP VIEW chain_read_v1.dex_swap_volume_tracked_coverage");
    assert.deepEqual(await oldieVolume(), nativeVolume);

    // A curve still filling trades on its curve, not a DEX: no DEX figure. Discover leaves it out (it lists only on Graduating); a saved read finds it.
    const filling = coinOf(hex("cf1"), "FILLING");
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'FILLING','FILLING',9)", [filling]);
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,'5000000000',$5)`, [`blast_curve:${hex("cf10")}`, filling, SUI, now - DAY, { graduation_target: "8000000000000" }]);
    await seedChainRead(admin, { activity: [activity("trade_buy", W.anon, null, now - 2 * MINUTE, { checkpoint: 49999, coin_type: filling, coin_amount: "1000000000", quote_amount: "5000000000", usd_value: "5" })] });
    const listed = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_volume=1&limit=50"), "home-coins-page");
    assert.equal(listed.coins.some((coin) => coin.symbol === "FILLING"), false, "the default read stays off the live curves");
    const byId = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(filling)}&dex_volume=1`), "home-coins-page");
    assert.deepEqual(byId.coins.map((coin) => [coin.symbol, coin.dex_volume]), [["FILLING", undefined]]);
  }));

test("Trending daily gain orders the entire market before cutting a page", { skip }, () =>
  withFixture(async ({ admin, discover, now }) => {
    const at = now - DAY - 5 * MINUTE;
    await seedChainRead(admin, {
      activity: [
        buy(W.anon, ORBIT, 5000, now - MINUTE, { checkpoint: 49_998 }),
        buy(W.satoshi, EMAN, 1200, now - MINUTE, { checkpoint: 49_999, presale_id: P.eman }),
      ],
      price_history: [{
        coin_type: coinOf(P.eman, "EMAN"), resolution: "5m", bucket_ms: Math.floor(at / (5 * MINUTE)) * 5 * MINUTE,
        usd_price: "0.1", as_of_ms: at, source: "pool",
      }],
    });
    const read = async (suffix: string) => ok<HomeCoinsPage>(await discover("?sort=trending&limit=1&rolling_change=1" + suffix), "home-coins-page");
    assert.deepEqual(symbols((await read("")).coins), ["ORBIT"]);
    const first = await read("&daily_gainers=1");
    assert.deepEqual(symbols(first.coins), ["EMAN"]);
    assert.equal(first.coins[0]?.change_24h_bps, 10_000);
    assert.ok(first.next_cursor);
    const second = await read("&daily_gainers=1&cursor=" + encodeURIComponent(first.next_cursor));
    assert.deepEqual(symbols(second.coins), ["ORBIT"]);
    assert.equal(second.coins[0]?.change_24h_bps, 2_500);
  }));

test("Sparse coins retain a full 24-hour comparison and Home labels shorter native and legacy comparisons", { skip }, () =>
  withFixture(async ({ admin, coins, discover, following, market, now, replica }) => {
    const poolId = hex("c001");
    const joey = coinOf(hex("bcd73dc8"), "JOEY");
    const young = coinOf(hex("add"), "YOUNG");
    const legacy = coinOf(P.eman, "EMAN");
    const latestNative = now - MINUTE;
    const cutoff = now - DAY;
    const asOf = cutoff - 5 * MINUTE;
    const firstTrade = now - 50 * MINUTE;
    const bucketOf = (at: number) => Math.floor(at / (5 * MINUTE)) * (5 * MINUTE);
    await seedChainRead(admin, {
      coin_metadata: [
        { coin_type: SUI, name: "Sui", symbol: "SUI", description: null, icon_url: null, decimals: 9 },
        { coin_type: joey, name: "Joey", symbol: "JOEY", description: null, icon_url: null, decimals: 9 },
        { coin_type: young, name: "Young", symbol: "YOUNG", description: null, icon_url: null, decimals: 9 },
      ],
      prices: [
        { coin_type: joey, usd_price: "0.03", as_of_ms: now, source: "pool" },
      ],
      price_history: [
        { coin_type: joey, resolution: "5m", bucket_ms: bucketOf(cutoff - 67 * MINUTE), usd_price: "0.02", as_of_ms: cutoff - 67 * MINUTE, source: "pool" },
        { coin_type: legacy, resolution: "5m", bucket_ms: bucketOf(firstTrade - 5 * MINUTE), usd_price: "0", as_of_ms: firstTrade - 5 * MINUTE, source: "pool" },
        { coin_type: legacy, resolution: "5m", bucket_ms: bucketOf(firstTrade), usd_price: "0.1", as_of_ms: firstTrade, source: "pool" },
        { coin_type: legacy, resolution: "5m", bucket_ms: bucketOf(firstTrade + 5 * MINUTE), usd_price: "0.15", as_of_ms: firstTrade + 5 * MINUTE, source: "pool" },
        { coin_type: coinOf(P.quiet, "QUIET"), resolution: "5m", bucket_ms: bucketOf(firstTrade), usd_price: "0.07", as_of_ms: firstTrade, source: "pool" },
      ],
    });
    await admin.query(
      "UPDATE blast_infra_fixture.prices SET usd_price = 0.1, as_of_ms = $2 WHERE coin_type = $1",
      [legacy, firstTrade],
    );
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0), ($5,'launch',$5,$6,$3,'cetus',$5,$4,40001,0)`,
    [poolId, joey, `${hex("c")}::cetus::Venue`, SUI, hex("c002"), young]);
    await admin.query(`INSERT INTO blast_infra_fixture.native_coin_prices VALUES
      ($1,$4,'0.02',$5), ($1,$4,'0.01',$6), ($2,$4,'0.02',$6), ($2,$4,'0.03',$7), ($3,$4,'0.01',$6)`,
    [joey, young, coinOf(P.orbit, "ORBIT"), cutoff, asOf, firstTrade, latestNative]);

    const options = "mobile_market=1&live_inputs=1&rolling_change=1";
    const list = await ok<HomeCoinsPage>(await discover(`?window=24h&${options}`), "home-coins-page");
    const row = list.coins.find((coin) => coin.coin_type === joey);
    assert.equal(row?.change_24h_bps, 5000);
    assert.equal(row.live_inputs?.open_24h_usd, "0.02");
    assert.equal(row.change_24h_from_ms, undefined);
    assert.equal(list.coins.find((coin) => coin.presale_id === P.orbit)?.change_24h_bps, 2500);
    const ids = `?presale=${encodeURIComponent(joey)}&presale=${encodeURIComponent(young)}&presale=${P.eman}`;
    const byId = await ok<HomeCoinsByIds>(await coins(`${ids}&${options}`), "home-coins-page");
    assert.deepEqual(byId.coins.map((coin) => [coin.change_24h_bps, coin.change_24h_from_ms]), [[5000, undefined], [5000, firstTrade], [5000, firstTrade]]);
    assert.deepEqual(byId.coins.slice(1).map((coin) => [coin.price_usd, coin.price_as_of_ms]), [["0.03", latestNative], ["0.15", firstTrade + 5 * MINUTE]]);
    assert.equal(row.live_inputs?.open_24h_until_ms, (Math.floor(now / MINUTE) + 1) * MINUTE);
    const followed = await ok<HomeFollowingResponse>(
      await following("ben", { mode: "coins", window: "24h" }, `?${options}`),
      "home-following-response", "private, no-store",
    );
    assert.ok(followed.mode === "coins");
    assert.equal(followed.coins.find((coin) => coin.presale_id === P.quiet)?.change_24h_from_ms, firstTrade);
    const existingTab = await ok<HomeCoinsByIds>(await coins(`${ids}&mobile_market=1&live_inputs=1`), "home-coins-page");
    assert.deepEqual(existingTab.coins.map((coin) => [coin.change_24h_from_ms, coin.live_inputs?.open_24h_until_ms]),
      [[undefined, undefined], [undefined, undefined], [undefined, undefined]]);
    assert.equal(existingTab.coins[1]?.change_24h_bps, null);
    const fullDay = await ok<HomeCoinsByIds>(await coins(ids), "home-coins-page");
    assert.deepEqual(fullDay.coins.map((coin) => [coin.change_24h_bps, coin.change_24h_from_ms]), [[5000, undefined], [null, undefined], [null, undefined]]);
    const detail = await ok<HomeCoinMarket>(await market(`?coin=${encodeURIComponent(joey)}`), "home-coin-market");
    assert.deepEqual([detail.windows["24h"].open_usd, detail.windows["24h"].open_as_of_ms, detail.windows["24h"].change_bps], ["0.02", asOf, 5000]);
    assert.equal(detail.windows["1h"].change_bps, null);
    // A single priced swap still gives a labeled zero rather than a missing return.
    await admin.query(`DELETE FROM blast_infra_fixture.native_coin_prices WHERE coin_type = $1 AND as_of_ms = $2`, [young, latestNative]);
    const oneSwap = await ok<HomeCoinsByIds>(
      await coins(`?presale=${encodeURIComponent(young)}&${options}`), "home-coins-page",
    );
    assert.deepEqual([oneSwap.coins[0]?.change_24h_bps, oneSwap.coins[0]?.change_24h_from_ms], [0, firstTrade]);
    const youngMarket = await ok<HomeCoinMarket>(await market(`?coin=${encodeURIComponent(young)}`), "home-coin-market");
    assert.deepEqual([youngMarket.windows["24h"].open_usd, youngMarket.windows["24h"].open_as_of_ms, youngMarket.windows["24h"].change_bps], [null, null, null]);
    await seedChainRead(admin, { prices: [{ coin_type: young, usd_price: "0.03", as_of_ms: now, source: "pool" }] });
    await admin.query(`DELETE FROM blast_infra_fixture.native_coin_prices WHERE coin_type = $1`, [young]);
    const onlyProjection = await ok<HomeCoinsByIds>(
      await coins(`?presale=${encodeURIComponent(young)}&${options}`), "home-coins-page",
    );
    assert.deepEqual([onlyProjection.coins[0]?.change_24h_bps, onlyProjection.coins[0]?.change_24h_from_ms], [0, now]);
    const history = await readPrices(replica, { presales: [], coins: [joey, young], window: "24h", points: 60 }, now);
    assert.deepEqual([history.prices[0]?.price_24h_usd, history.prices[0]?.change_24h_bps, history.prices[0]?.points[0]], ["0.02", 5000, [cutoff, "0.02"]]);
    assert.deepEqual([history.prices[1]?.price_24h_usd, history.prices[1]?.change_24h_bps, history.prices[1]?.points], [null, null, []]);
  }));

test("Discover: one item per coin, counts by identity, directions kept apart, honest market facts, the rank explained", { skip }, () =>
  withFixture(async ({ discover, replica, now }) => {
    const page = await ok<HomeCoinsPage>(await discover(), "home-coins-page");
    assert.deepEqual(symbols(page.coins), firstPage([...FIXTURE_SYMBOLS, ...TRACKED_SYMBOLS]));
    assert.equal(page.clock_ms, now);
    const orbit = page.coins[1]!;
    // Maya's two wallets are one participant; priv and late are wallets; the split transaction is two events; the future, old and uncommitted rows are out.
    assert.equal(orbit.activity.participants, 6);
    assert.equal(orbit.activity.events, 10);
    assert.deepEqual([orbit.activity.buyers, orbit.activity.sellers, orbit.activity.backers, orbit.activity.claimers], [5, 2, 0, 0]);
    assert.deepEqual(orbit.activity.bought.map((amount) => [amount.quote_symbol, amount.atoms, amount.usd, amount.usd_complete]), [["USDC", "370000000", "370.00", true]]);
    assert.deepEqual(orbit.activity.sold.map((amount) => [amount.atoms, amount.usd]), [["65000000", "65.00"]]);
    assert.equal(orbit.activity.scope, "pool");
    assert.deepEqual([orbit.activity.from_ms, orbit.activity.to_ms], [now - DAY, now]);
    // Market facts: a fresh price, the 24 h move from the real bucket, holders, FDV from the terms, two posts with a why.
    assert.deepEqual([orbit.price_usd, orbit.change_24h_bps, orbit.holders, orbit.fdv_usd, orbit.discussion.posts], ["0.05", 2500, 42, "50000.00", 2]);
    assert.equal(orbit.launched_ms, now - 2 * DAY);
    assert.equal(orbit.tradable, true);
    assert.equal(orbit.rank.why, "6 participants · 10 trades · 2 sold in the last 24h");
    // The biggest holders: jules, then maya (two wallets as one), then an unnamed wallet; the pool's address never; shares of the terms' supply.
    assert.deepEqual(orbit.top_holders.holders.slice(0, 3).map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : "wallet", holder.balance, holder.share_bps]), [["jules", "5000000000000", 50], ["maya", "1500000000000", 15], ["wallet", "60000000000", 0]]);
    assert.equal(orbit.top_holders.holders.length, 10);
    assert.deepEqual(orbit.top_holders.holders.slice(3).map((holder) => holder.balance), [12, 11, 10, 9, 8, 7, 6].map((balance) => (BigInt(balance) * 1_000_000_000n).toString()));
    // Combine balances before rounding: individually sub-basis-point holdings still count.
    assert.equal(orbit.top_holders.share_bps, 66);
    assert.deepEqual(page.coins[2]!.top_holders, { holders: [], share_bps: null });
    // The preview: the newest rows, a seller among them, a private account and a late-named one as wallets only.
    assert.equal(orbit.activity.preview.length, 3);
    assert.equal(orbit.activity.preview[0]!.key, "c:maya");
    assert.deepEqual([orbit.activity.preview[0]!.buys?.count, orbit.activity.preview[0]!.sells?.count], [3, 1]);
    assert.ok(orbit.activity.preview.some((row) => row.sells !== null));
    assert.ok(!JSON.stringify(orbit).includes("priv") && !JSON.stringify(orbit).includes("c:late"));
    // EMAN: one participant four buys and a claim; an old price keeps its observation timestamp; the projection failing is no FDV.
    const eman = page.coins[2]!;
    assert.deepEqual([eman.activity.participants, eman.activity.events, eman.activity.buyers, eman.activity.claimers], [1, 5, 1, 1]);
    assert.deepEqual([eman.price_usd, eman.change_24h_bps, eman.fdv_usd, eman.holders], ["0.2", null, null, null]);
    assert.deepEqual([eman.activity.preview[0]!.buys?.count, eman.activity.preview[0]!.claims?.count, eman.activity.preview[0]!.sells], [4, 1, null]);
    // The crowd: 23 wallets, each once.
    const crowd = page.coins[0]!;
    assert.deepEqual([crowd.activity.participants, crowd.activity.events], [23, 23]);
    // Relevant: the weighted score leads the order, and many traders lead one busy wallet.
    const scores = page.coins.map((coin) => coin.rank.score);
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
    assert.ok(crowd.rank.score > orbit.rank.score && orbit.rank.score > eman.rank.score);
    // New holders' baseline: the last count at or before the window's start (a change exactly on it counts), none before the first row.
    const start = async (fromMs: number) => [...(await readCoinFacts(replica, { kind: "ids", presaleIds: [P.orbit, P.crowd, P.eman] }, { fromMs, toMs: now })).values()]
      .map((row) => [row.symbol, row.holders, row.holders_at_start]);
    assert.deepEqual(new Set(await start(now - DAY)), new Set([["ORBIT", "42", "10"], ["CROWD", "23", "0"], ["EMAN", null, null]]));
    assert.deepEqual(new Set(await start(now - HOUR)), new Set([["ORBIT", "42", "42"], ["CROWD", "23", "0"], ["EMAN", null, null]]));
    assert.deepEqual(new Set(await start(now - 6 * DAY)), new Set([["ORBIT", "42", null], ["CROWD", "23", null], ["EMAN", null, null]]));
    // A quiet coin is shown, last, and says so.
    const quiet = page.coins[4]!;
    assert.deepEqual([quiet.activity.participants, quiet.rank.why], [0, "No activity in the last 24h"]);
    assert.equal(page.coins[3]!.tradable, false);
    // The default page ends the list only when every coin fits on it.
    assert.equal(page.next_cursor === null, FIXTURE_SYMBOLS.length + TRACKED_SYMBOLS.length <= HOME_PAGE_DEFAULT);
    // No viewer field, no account id, no private identity.
    assert.doesNotMatch(JSON.stringify(page), /"(viewer|follows_you|following|relation|account_id)"/);
    assert.doesNotMatch(JSON.stringify(page), /00000000-0000-4000/);
  }));

test("coins a swap's route kept or sent on are no sale in a coin's counts and sums; what may be a sale stays", { skip }, () =>
  withFixture(async ({ admin, discover, market, now }) => {
    const figures = async () => {
      const page = await ok<HomeCoinsPage>(await discover(), "home-coins-page");
      const { events, buyers, sellers, bought, sold } = page.coins.find((coin) => coin.symbol === "ORBIT")!.activity;
      const day = (await ok<HomeCoinMarket>(await market(`?coin=${encodeURIComponent(coinOf(P.orbit, "ORBIT"))}`), "home-coin-market")).windows["24h"];
      return { events, buyers, sellers, bought: bought[0]!.atoms, sold: sold[0]!.atoms, priced: sold[0]!.usd_complete, day: [day.buys, day.sells, day.bought_usd, day.sold_usd] };
    };
    const at = now - 2 * MINUTE;
    // A $4 swap of 80 coins, and the row its transaction left in the balances: a sell for the same $4 of USDC, without dollars.
    const swap = (slot: number, left: number, side = buy) => {
      const swapped = side(hex(`ee0${slot}`), ORBIT, 4, at, { checkpoint: 49_990, tx_slot: slot, event_slot: 4 });
      return [swapped, { ...swapped, kind: "trade_sell", event_slot: 4_294_967_295, part: 1, venue: "other", usd_value: null, coin_amount: String(left * 1e9) }];
    };
    const poolSwap = (slot: number, event: number) =>
      admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume VALUES (49990, $1, $2, $3, 'cetus', 'pool', $4, $5, 4000000, NULL)", [slot, event, at, coinOf(P.orbit, "ORBIT"), QUOTE]);
    assert.deepEqual(await figures(), { events: 10, buyers: 5, sellers: 2, bought: "370000000", sold: "65000000", priced: true, day: [8, 2, "370.00", "65.00"] });

    // Sent on whole, and a fee beside two more swaps. The pool swap is the first buy's own.
    await seedChainRead(admin, { activity: [...swap(1, 80), ...swap(2, 0.24), { ...swap(2, 0)[1]!, kind: "trade_unresolved", part: 4_294_967_295, quote_amount: "0", coin_amount: null }] });
    await poolSwap(1, 4);
    assert.deepEqual(await figures(), { events: 12, buyers: 7, sellers: 2, bought: "378000000", sold: "65000000", priced: true, day: [10, 2, "378.00", "65.00"] });

    // May be sales: beside a pool swap no row shows, beside two or more swaps, and a second sell with its own payment.
    await seedChainRead(admin, { activity: [...swap(3, 80), ...swap(4, 80), { ...swap(4, 0)[1]!, kind: "trade_unresolved", part: 4_294_967_295, quote_amount: "0", coin_amount: null }, ...swap(5, 80, sell)] });
    await poolSwap(3, 7);
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_settlements VALUES (49990, 5, 4294967295, 1, $1, 4000000, NULL)", [QUOTE]);
    const kept = await figures();
    assert.deepEqual([kept.events, kept.buyers, kept.sellers, kept.sold, kept.priced, kept.day.slice(0, 2)], [18, 9, 5, "81000000", false, [12, 6]]);
  }));

test("An old client's traction flag is ignored: it gets the Relevant page", { skip }, () =>
  withFixture(async ({ discover }) => {
    const flagged = await ok<HomeCoinsPage>(await discover("?window=1h&sort=relevant&traction=1"), "home-coins-page");
    const regular = await ok<HomeCoinsPage>(await discover("?window=1h&sort=relevant"), "home-coins-page");
    assert.deepEqual(symbols(flagged.coins), symbols(regular.coins));
  }));

test("Discover: the window, the sorts, the filters and the keyset page are coherent over every coin", { skip }, () =>
  withFixture(async ({ discover }) => {
    const hour = await ok<HomeCoinsPage>(await discover("?window=1h"), "home-coins-page");
    const orbit = hour.coins.find((coin) => coin.symbol === "ORBIT")!;
    assert.deepEqual([orbit.activity.window, orbit.activity.participants, orbit.activity.events], ["1h", 6, 10]);
    assert.equal(hour.coins.find((coin) => coin.symbol === "EMAN")!.activity.events, 1);
    assert.equal(hour.coins.find((coin) => coin.symbol === "CROWD")!.activity.participants, 23);
    assert.deepEqual(symbols((await ok<HomeCoinsPage>(await discover("?sort=newest"), "home-coins-page")).coins), firstPage(["ORBIT", "CROWD", "AFTR", "EMAN", "QUIET", ...TRACKED_SYMBOLS]));
    const trending = await ok<HomeCoinsPage>(await discover("?sort=trending"), "home-coins-page");
    assert.deepEqual(symbols(trending.coins), firstPage([...FIXTURE_SYMBOLS, ...TRACKED_SYMBOLS]));
    // `ranked` only when asked for: a client loaded before the field, which never asks, never receives it.
    assert.equal("ranked" in trending, false);
    const counted = await ok<HomeCoinsPage>(await discover("?sort=trending&ranked=1"), "home-coins-page");
    // CROWD, ORBIT and EMAN have activity in the 24h window; AFTR has none and QUIET last traded 30 h ago.
    assert.deepEqual([symbols(counted.coins), counted.ranked], [symbols(trending.coins), 3]);
    assert.deepEqual(symbols((await ok<HomeCoinsPage>(await discover("?min_participants=2"), "home-coins-page")).coins), ["CROWD", "ORBIT"]);
    assert.deepEqual(symbols((await ok<HomeCoinsPage>(await discover("?age=7d"), "home-coins-page")).coins), ["CROWD", "ORBIT"]);
    assert.deepEqual(symbols((await ok<HomeCoinsPage>(await discover("?tradable=1"), "home-coins-page")).coins), firstPage(["CROWD", "ORBIT", "EMAN", "QUIET", ...TRACKED_SYMBOLS]));
    const first = await ok<HomeCoinsPage>(await discover("?limit=2"), "home-coins-page");
    assert.deepEqual(symbols(first.coins), ["CROWD", "ORBIT"]);
    assert.ok(first.next_cursor);
    const second = await ok<HomeCoinsPage>(await discover(`?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`), "home-coins-page");
    assert.deepEqual(symbols(second.coins), ["EMAN", "AFTR"]);
    // The rest by cursor, two at a time: QUIET, then every tracked pool, and no cursor after the last.
    const rest: string[][] = [];
    for (let cursor = second.next_cursor; cursor !== null;) {
      assert.ok(rest.length < TRACKED_SYMBOLS.length, "the cursor never ends");
      const next = await ok<HomeCoinsPage>(await discover(`?limit=2&cursor=${encodeURIComponent(cursor)}`), "home-coins-page");
      rest.push(symbols(next.coins));
      cursor = next.next_cursor;
    }
    const after = ["QUIET", ...TRACKED_SYMBOLS];
    assert.deepEqual(rest, Array.from({ length: Math.ceil(after.length / 2) }, (_, index) => after.slice(index * 2, index * 2 + 2)));
    // The same list by page number: the page, how many pages at this size, how many coins in all; past the end, an empty page.
    const total = FIXTURE_SYMBOLS.length + TRACKED_SYMBOLS.length;
    const pages = Math.ceil(total / 2);
    assert.deepEqual([first.page, first.pages, first.total], [1, pages, total]);
    const numbered = await ok<HomeCoinsPage>(await discover("?limit=2&page=2"), "home-coins-page");
    assert.deepEqual([symbols(numbered.coins), numbered.page, numbered.pages, numbered.total], [symbols(second.coins), 2, pages, total]);
    const beyond = await ok<HomeCoinsPage>(await discover(`?limit=2&page=${pages + 1}`), "home-coins-page");
    assert.deepEqual([beyond.coins, beyond.page, beyond.pages], [[], pages + 1, pages]);
    for (const bad of ["?cursor=nope", `?sort=newest&cursor=${encodeURIComponent(first.next_cursor!)}`, "?window=7d", "?min_participants=x", "?limit=99", "?page=0", `?page=2&cursor=${encodeURIComponent(first.next_cursor!)}`]) {
      const response = await discover(bad);
      assert.equal(response.status, 400, bad);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  }));

test("Discovery and direct lookups both exclude test markets", { skip }, () =>
  withFixture(async ({ admin, coins, discover, now }) => {
    const testSale = hex("7e57");
    await seedChainRead(admin, {
      presales: [presale(testSale, "TEST", "migrated", {
        quote_type: CREATE_TEST_SUI_QUOTE_TYPE, quote_symbol: "TEST_SUI", quote_decimals: 9,
      })],
      coin_holder_history: [{ coin_type: coinOf(testSale, "TEST"), checkpoint: 45_000, timestamp_ms: now - HOUR, holders: 999 }],
    });

    const first = await ok<HomeCoinsPage>(await discover("?sort=held&limit=5"), "home-coins-page");
    assert.deepEqual([symbols(first.coins), first.total, first.pages], [
      ["ORBIT", "CROWD", "EMAN", "AFTR", "QUIET"], FIXTURE_SYMBOLS.length + TRACKED_SYMBOLS.length, Math.ceil((FIXTURE_SYMBOLS.length + TRACKED_SYMBOLS.length) / 5),
    ]);
    assert.ok(first.next_cursor);
    const byId = await ok<HomeCoinsByIds>(await coins(`?presale=${testSale}`), "home-coins-page");
    assert.deepEqual(symbols(byId.coins), []);
  }));

test("Discover: public and the same for every caller; trades hidden leave only presale kinds", { skip }, () =>
  withFixture(async ({ discover }) => {
    const plain = await ok<HomeCoinsPage>(await discover(), "home-coins-page");
    const withToken = await ok<HomeCoinsPage>(await discover("", { headers: { authorization: bearer(did("ben")), cookie: "__Host-blast_wallet=x" } }), "home-coins-page");
    assert.deepEqual({ ...withToken, as_of: null }, { ...plain, as_of: null });
    const hidden = await ok<HomeCoinsPage>(await discover("", { trades: false }), "home-coins-page");
    const eman = hidden.coins.find((coin) => coin.symbol === "EMAN")!;
    assert.deepEqual([eman.activity.events, eman.activity.claimers, eman.activity.buyers], [1, 1, 0]);
    assert.equal(hidden.coins.find((coin) => coin.symbol === "ORBIT")!.activity.events, 0);
  }));

test("Coins by id (the Watchlist): the order asked, presales included with commitments, the unshown ids named", { skip }, () =>
  withFixture(async ({ coins }) => {
    const unknown = hex("f00d");
    const body = await ok<HomeCoinsByIds>(await coins(`?presale=${P.halo}&presale=${P.orbit}&presale=${P.excluded}&presale=${P.incomplete}&presale=${unknown}&presale=${P.orbit}`), "home-coins-page");
    assert.deepEqual(symbols(body.coins), ["HALO", "ORBIT"]);
    assert.deepEqual(body.missing, [P.excluded, P.incomplete, unknown]);
    const halo = body.coins[0]!;
    assert.deepEqual([halo.lifecycle, halo.tradable, halo.launched_ms, halo.price_usd], ["open", false, null, null]);
    // Maya's two commits are one backer; commitments are commitments, never buys.
    assert.deepEqual([halo.activity.participants, halo.activity.backers, halo.activity.buyers, halo.activity.events], [2, 2, 0, 3]);
    assert.deepEqual(halo.activity.committed.map((amount) => [amount.quote_symbol, amount.atoms, amount.usd]), [["USDC", "170000000", "170.00"]]);
    assert.deepEqual(halo.activity.bought, []);
    assert.equal(halo.rank.why, "2 participants · 3 commitments in the last 24h");
    for (const bad of ["", "?presale=abc", `?presale=${P.orbit}&window=2h`]) assert.equal((await coins(bad)).status, 400, bad);
  }));

test("uncached market reads also mark exclusions only for opted-in clients", { skip }, () =>
  withFixture(async ({ coins }) => {
    const path = "?by_coin=1&presale=" + encodeURIComponent(CREATE_TEST_SUI_QUOTE_TYPE);
    const page = await ok<HomeCoinsByIds>(await coins(path + "&visibility=1"), "home-coins-page");
    assert.deepEqual(page.excluded, [CREATE_TEST_SUI_QUOTE_TYPE]);
    assert.equal((await ok<HomeCoinsByIds>(await coins(path), "home-coins-page")).excluded, undefined);
  }));

test("by_coin distinguishes test markets from unknown keys only on request, including cache hits", { skip }, () =>
  withFixture(async ({ admin, coins }) => {
    const quote = TEST_SUI_COIN_TYPES[1]!.replace(/^0x[0-9a-f]+/, address => "0x" + address.slice(2).toUpperCase());
    const { rows } = await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1 WHERE presale_id=$2 RETURNING sale_token", [quote, P.orbit]);
    const excluded = [P.orbit, rows[0].sale_token, CREATE_TEST_SUI_QUOTE_TYPE];
    const unknown = "0x" + "e".repeat(64);
    const path = "?by_coin=1&presale=" + [...excluded, unknown, P.halo].map(encodeURIComponent).join("&presale=");
    const plain = await ok<HomeCoinsByIds>(await coins(path), "home-coins-page");
    assert.equal(plain.excluded, undefined);
    const page = await ok<HomeCoinsByIds>(await coins(path + "&visibility=1"), "home-coins-page");
    assert.deepEqual(symbols(page.coins), ["HALO"]);
    assert.deepEqual(new Set(page.missing), new Set([...excluded, unknown]));
    assert.deepEqual(new Set(page.excluded), new Set(excluded));
    assert.deepEqual(await ok<HomeCoinsByIds>(await coins(path), "home-coins-page"), plain);
  }, { cached: true }));

test("by_coin opts into independent clocks without changing legacy, hidden or other window reads", { skip }, async () => {
  let elapsed = 0;
  await withFixture(async ({ coins }) => {
    const path = `?presale=${P.orbit}&mobile_market=1&live_inputs=1&rolling_change=1`;
    const base = await ok<HomeCoinsByIds>(await coins(path), "home-coins-page");
    assert.equal(base.row_clocks, undefined);
    const cached = await ok<HomeCoinsByIds>(await coins(path + "&by_coin=1"), "home-coins-page");
    assert.deepEqual(cached.coins, base.coins);
    assert.deepEqual(cached.row_clocks?.[P.orbit]?.as_of, cached.as_of);
    const exact = exactPool();
    if (exact) {
      const mixed = await ok<HomeCoinsByIds>(await coins(path + `&by_coin=1&presale=${encodeURIComponent(exact.coinType)}`), "home-coins-page");
      assert.deepEqual(mixed.missing, [exact.coinType]);
    }
    elapsed = 4000;
    const mixed = await ok<HomeCoinsByIds>(await coins(path + `&by_coin=1&presale=${P.halo}`), "home-coins-page", "public, s-maxage=6, stale-while-revalidate=20");
    assert.deepEqual(symbols(mixed.coins), ["ORBIT", "HALO"]);
    assert.deepEqual(mixed.coins[0], base.coins[0]);
    assert.deepEqual(mixed.pool_volumes?.[base.coins[0]!.coin_type], base.pool_volumes?.[base.coins[0]!.coin_type]);
    const hidden = await ok<HomeCoinsByIds>(await coins(path + "&by_coin=1", { trades: false }), "home-coins-page");
    assert.equal(hidden.coins[0]!.activity.buyers, 0);
    const hour = await ok<HomeCoinsByIds>(await coins(path + "&by_coin=1&window=1h"), "home-coins-page");
    assert.equal(hour.coins[0]!.activity.window, "1h");
    assert.equal((await coins(path + "&by_coin=1&presale=invalid")).status, 400);
  }, { cached: true, elapsedMs: () => elapsed });
});

test("Migrated sale market: bounded top 100, grouped accounts, exact backend volume, and independent caches", { skip }, () =>
  withFixture(async ({ coins, admin }) => {
    await seedChainRead(admin, { coin_balances: Array.from({ length: 120 }, (_, index) => ({
      coin_type: coinOf(P.orbit, "ORBIT"), owner: hex(`d${index.toString(16).padStart(3, "0")}`),
      balance: String(index + 1), updated_checkpoint: 45_000,
    })) });
    const path = `?presale=${P.orbit}`;
    const standard = await ok<HomeCoinsByIds>(await coins(path), "home-coins-page");
    assert.equal(standard.coins[0]!.top_holders.holders.length, 10);
    const expanded = await ok<HomeCoinsByIds>(await coins(`${path}&holder_limit=100`), "home-coins-page");
    const coin = expanded.coins[0]!;
    const holders = coin.top_holders.holders;
    assert.equal(holders.length, 100);
    assert.deepEqual(holders.slice(0, 2).map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : null, holder.balance, holder.share_bps]), [["jules", "5000000000000", 50], ["maya", "1500000000000", 15]]);
    assert.ok(holders.every((holder, index) => index === 0 || BigInt(holders[index - 1]!.balance) >= BigInt(holder.balance)));
    assert.deepEqual(expanded.pool_volumes?.[coin.coin_type]?.map((amount) => [amount.quote_symbol, amount.atoms]), [["USDC", "435000000"]]);
    assert.deepEqual(await ok<HomeCoinsByIds>(await coins(path), "home-coins-page"), standard);
    const hidden = await ok<HomeCoinsByIds>(await coins(`${path}&holder_limit=100`, { trades: false }), "home-coins-page");
    assert.equal(hidden.pool_volumes?.[coin.coin_type], null);
    assert.equal(hidden.coins[0]!.top_holders.holders.length, 100);
    const quiet = await ok<HomeCoinsByIds>(await coins(`?presale=${P.quiet}`), "home-coins-page");
    assert.equal(quiet.pool_volumes?.[quiet.coins[0]!.coin_type]?.[0]?.atoms, "0");
    for (const suffix of ["101", "0", "no", "100&holder_limit=10", `100&presale=${P.halo}`]) {
      assert.equal((await coins(`${path}&holder_limit=${suffix}`)).status, 400);
    }
  }, { cached: true }));

test("Traders: only public P&L appears, with ranked holdings and bounded public data", { skip }, () =>
  withFixture(async ({ admin, traders, now }) => {
    await seedTradeReceipts(admin);
    const page = await ok<HomeTradersPage>(await traders(), "home-traders-page", "public, s-maxage=10");
    assert.equal(page.clock_ms, now);
    // Only Maya has opted into public P&L; active accounts with private P&L are omitted.
    assert.deepEqual(keysOf(page.traders), ["c:maya"]);
    const maya = page.traders[0]!;
    assert.deepEqual([maya.coins_total, maya.coins.map((coin) => coin.symbol), maya.events_total], [2, ["ORBIT", "HALO"], 6]);
    // The card: her directions in each coin, kept apart; the coin's identity for the words.
    assert.deepEqual(maya.coins.map((coin) => [coin.buys?.count ?? null, coin.sells?.count ?? null, coin.commits?.count ?? null, coin.claims, coin.decimals]), [[3, 1, null, null, 9], [null, null, 2, null, 9]]);
    assert.deepEqual([maya.coins[0]!.latest_ms, maya.coins[1]!.commits?.amounts[0]?.usd, maya.coins[0]!.icon_url], [now - 2 * MINUTE, "150.00", "https://cdn.blast.fun/ORBIT.png"]);
    assert.deepEqual([maya.buys?.count, maya.sells?.count, maya.commits?.count, maya.claims], [3, 1, 2, null]);
    assert.deepEqual([maya.buys?.amounts[0]?.usd, maya.sells?.amounts[0]?.usd, maya.commits?.amounts[0]?.usd], ["100.00", "25.00", "150.00"]);
    assert.deepEqual([maya.latest_kind, maya.latest_ms, maya.followers], ["trade_sell", now - 2 * MINUTE, 1]);
    // Her buys cost $100, the sale returned $25, and 1,500 ORBIT at $0.05 are worth the remaining $75.
    assert.deepEqual(maya.portfolio, { public: true, value_usd: "75.00", pnl_usd: "0.00" });
    assert.equal(maya.rank, 1);
    assert.deepEqual(maya.holdings?.map((holding) => [holding.symbol, holding.balance, holding.value_usd, holding.share_bps]), [["ORBIT", "1500000000000", "75.00", 10000]]);
    assert.ok(page.traders.every((trader) => trader.actor.type === "account"));
    // No wallet-only identity (the private account, the late-named one, the crowd), no hidden sale, no viewer field, no account id.
    assert.doesNotMatch(JSON.stringify(page), /aa05|aa06|bb01|0xcc|HID|INC|"(viewer|relation|account_id)"|00000000-0000-4000/);
    // The activity window changes eligibility, never the P&L privacy gate.
    const hour = await ok<HomeTradersPage>(await traders("?window=1h"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([hour.window, keysOf(hour.traders)], ["1h", ["c:maya"]]);
    // Trades hidden: the presale kinds alone remain.
    const presaleOnly = await ok<HomeTradersPage>(await traders("", { trades: false }), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual(presaleOnly.traders.map((trader) => [trader.key, trader.events_total, trader.coins.map((coin) => coin.symbol)]), [["c:maya", 2, ["HALO"]]]);
    assert.equal((await traders("?window=7d")).status, 400);
    assert.equal((await traders("?window=1h&window=24h")).status, 400);
  }));

test("Traders to follow: who shares and made money in the last seven days, the most first; whoever stops sharing leaves at once, and nobody sees who blocked them", { skip }, () => {
  let elapsed = 0;
  return withFixture(async ({ admin, weekTraders, now }) => {
    // What each bought for and sold for, when, and what is still held (at $0.05).
    const stories = [
      { name: "winner", bought: 10, sold: 60, at: now - 2 * DAY },
      { name: "holder", bought: 1, sold: 0, at: now - DAY, price: 0.02 },
      { name: "loser", bought: 50, sold: 5, at: now - 3 * DAY },
      { name: "secret", bought: 1, sold: 90, at: now - 2 * DAY },
      { name: "older", bought: 1, sold: 90, at: now - 9 * DAY },
      { name: "second", bought: 10, sold: 30.5, at: now - 6 * DAY },
    ].map((story, i) => ({ ...story, id: uuid(3000 + i), wallet: hex((30000 + i).toString(16)) }));
    const activity: ChainActivityRow[] = [];
    const held: { coin_type: string; owner: string; balance: string; updated_checkpoint: number }[] = [];
    for (const { name, bought, sold, at, id, wallet, price = 0.05 } of stories) {
      await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
        VALUES ($1, $2, $3, $3, $4, $3, 'public', to_timestamp($5 / 1000.0), to_timestamp($5 / 1000.0), $6)`, [id, did(name), name, `x-${name}`, now - 30 * DAY, name !== "secret"]);
      await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [wallet, id, now - 30 * DAY]);
      await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms) VALUES ($1, $2)", [wallet, now]);
      const atoms = String(Math.round(bought / price) * 1e9);
      activity.push(buy(wallet, QUIET, bought, at, { coin_amount: atoms }));
      if (sold) activity.push(sell(wallet, QUIET, sold, at + HOUR, { coin_amount: atoms }));
      else held.push({ coin_type: coinOf(P.quiet, "QUIET"), owner: wallet, balance: atoms, updated_checkpoint: checkpoint });
    }
    await seedChainRead(admin, { activity, coin_balances: held, prices: [{ coin_type: coinOf(P.quiet, "QUIET"), usd_price: "0.05", as_of_ms: now, source: "pool" }] });
    await seedTradeReceipts(admin);
    const read = async (reader?: string) => {
      const response = await weekTraders(reader && bearer(did(reader)));
      assert.deepEqual([response.status, response.headers.get("cache-control")], [200, "private, no-store"]);
      return weekTradersSchema.parse(await response.json());
    };
    const figures = (answer: WeekTraders) => answer.traders.map(({ actor, pnl_usd }) => [actor.callsign, pnl_usd]);
    const first = await read();
    assert.deepEqual([figures(first), first.as_of_ms], [[["winner", "50.00"], ["second", "20.50"], ["holder", "1.50"]], now]);
    assert.doesNotMatch(JSON.stringify(first), /account_id|did:privy|0x/);

    // Minutes later the figures are still the ones worked out before, but who shares is asked again.
    elapsed = 60_000;
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [stories[0]!.id]);
    const second = await read();
    assert.deepEqual([figures(second), second.as_of_ms], [[["second", "20.50"], ["holder", "1.50"]], now]);

    // A block, whoever made it, hides each from the other. Nobody else notices.
    await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [stories[5]!.id, stories[2]!.id]);
    assert.deepEqual(figures(await read("loser")), [["holder", "1.50"]], "the one who was blocked");
    assert.deepEqual(figures(await read("second")), [["second", "20.50"], ["holder", "1.50"]]);
    await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [stories[5]!.id, stories[1]!.id]);
    assert.deepEqual(figures(await read("second")), [["second", "20.50"]], "the one who blocked");
    assert.deepEqual(figures(await read()), figures(second), "signed out");

    // A wallet taken off its account takes the figure it was part of along, before the next one is worked out.
    await admin.query("DELETE FROM social_account_wallets WHERE account_id = $1", [stories[5]!.id]);
    const without = await read();
    assert.deepEqual([figures(without), without.as_of_ms], [[["holder", "1.50"]], now]);
    assert.equal((await weekTraders("Bearer expired")).status, 401, "a session that can't be checked is not a signed-out reader");
  }, { cached: true, elapsedMs: () => elapsed });
});

test("Traders: the window's most recently active named accounts are the candidates, at most 100; pages and literal name and handle search keep their ranks; a wallet finds no one", { skip }, () =>
  withFixture(async ({ admin, traders, now }) => {
    // 121 named public accounts: quiet000 to quiet119 bought inside the 24 h window (quiet000 most recently), quiet120 two days ago.
    const accounts = Array.from({ length: 121 }, (_, i) => ({ account_id: uuid(1000 + i), callsign: `quiet${String(i).padStart(3, "0")}`, display_name: `Quiet Trader ${i}`, wallet: hex((10000 + i).toString(16)) }));
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
      SELECT account_id::uuid, 'did:privy:' || callsign, callsign, display_name, 'x-' || callsign, 'x' || callsign, 'public', to_timestamp($2 / 1000.0), to_timestamp($2 / 1000.0), true
      FROM jsonb_to_recordset($1::jsonb) AS r(account_id text, callsign text, display_name text)`, [JSON.stringify(accounts), now - 3 * DAY]);
    await admin.query(`INSERT INTO social_account_wallets (account_id, address, verified_at)
      SELECT account_id::uuid, wallet, to_timestamp($2 / 1000.0) FROM jsonb_to_recordset($1::jsonb) AS r(account_id text, wallet text)`, [JSON.stringify(accounts), now - 3 * DAY]);
    await admin.query(`INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms)
      SELECT wallet, $2 FROM jsonb_to_recordset($1::jsonb) AS r(wallet text)`, [JSON.stringify(accounts), now]);
    // Each wallet has one verified $1 purchase, still held at cost (a bare balance without a purchase cannot establish zero PnL).
    await seedChainRead(admin, {
      activity: accounts.map(({ wallet }, i) => buy(wallet, QUIET, 1, i === 120 ? now - 2 * DAY : now - 2 * HOUR - i * 1000)),
      coin_balances: accounts.map(({ wallet }) => ({ coin_type: coinOf(P.quiet, "QUIET"), owner: wallet, balance: "20000000000", updated_checkpoint: checkpoint })),
      prices: [{ coin_type: coinOf(P.quiet, "QUIET"), usd_price: "0.05", as_of_ms: now, source: "pool" }],
    });
    await seedTradeReceipts(admin);
    const start = performance.now();
    const first = await ok<HomeTradersPage>(await traders("?limit=50"), "home-traders-page", "public, s-maxage=10");
    const coldMs = performance.now() - start;
    const warmStart = performance.now();
    const second = await ok<HomeTradersPage>(await traders("?limit=50&page=2"), "home-traders-page", "public, s-maxage=10");
    const warmMs = performance.now() - warmStart;
    // Maya (active minutes ago) and the 99 most recently active quiet accounts: 100 candidates, every one priced.
    assert.deepEqual([first.total, first.global_total, first.traders.length, second.traders.length], [100, 100, 50, 50]);
    const keys = new Set([...first.traders, ...second.traders].map((row) => row.key));
    assert.equal(keys.size, 100);
    assert.ok(keys.has("c:maya") && keys.has("c:quiet098") && !keys.has("c:quiet099") && !keys.has("c:quiet120"));
    assert.ok(second.traders.every((row) => row.rank === 1));
    // The hour's window has Maya alone: the quiet accounts last traded two hours ago.
    const hour = await ok<HomeTradersPage>(await traders("?window=1h"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([hour.global_total, keysOf(hour.traders)], [1, ["c:maya"]]);
    for (const search of ["Quiet Trader 98", "@QUIET098", "@xquiet098"]) {
      const page = await ok<HomeTradersPage>(await traders(`?search=${encodeURIComponent(search)}`), "home-traders-page", "public, s-maxage=10");
      assert.deepEqual([page.total, page.global_total, keysOf(page.traders), page.traders[0]?.rank], [1, 100, ["c:quiet098"], 1]);
      assert.doesNotMatch(JSON.stringify(page.traders), new RegExp(`account_id|did:privy|${accounts[98].wallet}`, "i"));
    }
    // A wallet finds no candidate, whole or in part: wallet links are private.
    for (const search of [accounts[98].wallet, accounts[98].wallet.slice(0, 12)]) {
      assert.equal((await ok<HomeTradersPage>(await traders(`?search=${search}`), "home-traders-page", "public, s-maxage=10")).total, 0, search);
    }
    // Past the cap, and outside the window: not candidates.
    for (const search of ["@quiet099", "@quiet120"]) assert.equal((await ok<HomeTradersPage>(await traders(`?search=${search}`), "home-traders-page", "public, s-maxage=10")).total, 0, search);
    const noMatches = await ok<HomeTradersPage>(await traders("?search=%25_"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([noMatches.total, noMatches.traders, noMatches.page], [0, [], 1]);
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [accounts[98].account_id]);
    const privatePage = await ok<HomeTradersPage>(await traders("?search=@quiet098"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([privatePage.total, privatePage.traders], [0, []], "a cached financial read cannot reveal an opted-out account");
    await admin.query("UPDATE social_accounts SET sharing_since = NULL WHERE account_id = $1", [accounts[97].account_id]);
    const neverSharing = await ok<HomeTradersPage>(await traders("?search=@quiet097"), "home-traders-page", "public, s-maxage=10");
    assert.equal(neverSharing.total, 0);
    for (const bad of ["?page=0", "?limit=51", "?search=a&search=b"]) assert.equal((await traders(bad)).status, 400);
    console.log(`Traders leaderboard, 100 of 121 active candidates: cold ${Math.round(coldMs)}ms, warm page ${Math.round(warmMs)}ms (local disposable PostgreSQL)`);
  }, { cached: true }));

test("Traders: one read of a history answers the sales of all its coins, and one that cannot be read is no empty list", { skip }, () =>
  withFixture(async ({ admin, traders, traderPnl, forget, now }) => {
    const quiet = coinOf(P.quiet, "QUIET");
    await seedChainRead(admin, {
      activity: [buy(W.mayaA, QUIET, 2, now - 60_000), sell(W.mayaA, QUIET, 1, now - 30_000, { usd_value: "3.00" }),
        buy(W.mayaB, CROWD, 1, now - 50_000), sell(W.mayaB, CROWD, 1, now - 20_000, { usd_value: "0.50" })],
      coin_balances: [{ coin_type: quiet, owner: W.mayaA, balance: "20000000000", updated_checkpoint: checkpoint }],
      prices: [{ coin_type: quiet, usd_price: "0.05", as_of_ms: now, source: "pool" }],
    });
    await seedTradeReceipts(admin);
    await traderPnl(() => now).tick();
    const salesOf = async (coin: string) => {
      const answer = await traders("?" + new URLSearchParams({ results: "maya", coin }));
      return answer.status === 200 ? (await answer.json() as TraderCoinSales).sales.map(({ pnl_usd }) => pnl_usd) : answer.status;
    };
    assert.deepEqual(await salesOf(quiet), ["2.00"]);
    // From here on the history cannot be read.
    await admin.query("DELETE FROM blast_infra_fixture.wallet_sync WHERE owner = $1", [W.mayaA]);
    assert.deepEqual(await salesOf(coinOf(P.crowd, "CROWD")), ["-0.50"], "read with the other coin's");
    forget();
    assert.equal(await salesOf(quiet), 503);
  }, { cached: true }));

test("Traders: default and explicit scopes exclude test markets even when the previous ranking still has them", { skip }, () =>
  withFixture(async ({ admin, traders, marketBoard, traderPnl, now }) => {
    const quiet = coinOf(P.quiet, "QUIET");
    await seedChainRead(admin, {
      activity: [buy(W.mayaA, QUIET, 2, now - 60_000), sell(W.mayaA, QUIET, 1, now - 30_000, { usd_value: "3.00" })],
      coin_balances: [{ coin_type: quiet, owner: W.mayaA, balance: "20000000000", updated_checkpoint: checkpoint }],
      prices: [{ coin_type: quiet, usd_price: "0.05", as_of_ms: now, source: "pool" }],
    });
    await seedTradeReceipts(admin);
    const read = async (suffix: string) => ok<HomeTradersPage>(await traders("?search=@maya" + suffix), "home-traders-page", "public, s-maxage=10");
    let clock = now;
    const refresher = traderPnl(() => clock);
    await refresher.tick();
    const before = await read("&markets=live");
    assert.equal(before.total, 1);
    assert.equal(before.traders[0]?.portfolio.pnl_usd, (await read("")).traders[0]?.portfolio.pnl_usd);
    const { pnl_usd, wins, losses, holding } = await (await traders("?results=maya")).json() as HomeTraderResults;
    assert.equal(pnl_usd, before.traders[0]!.portfolio.pnl_usd);
    assert.equal(sum([wins.usd, losses.usd, holding.usd]), pnl_usd);
    assert.deepEqual(holding.coins.map(({ symbol }) => symbol), before.traders[0]!.holdings!.map(({ symbol }) => symbol));
    // The sales behind one line, from the same calculation. A coin nobody sold has none to ask for.
    const line = wins.coins.find(({ coin_type }) => coin_type === quiet)!;
    const salesOf = (callsign: string, coin: string) => traders("?" + new URLSearchParams({ results: callsign, coin }));
    const { total, sales } = await (await salesOf("maya", quiet)).json() as TraderCoinSales;
    assert.deepEqual([total, sales.map(({ position, digest, ...sale }) => [Boolean(position && digest), sale])], [line.sales, [[true,
      { timestamp_ms: now - 30_000, amount: line.amount, cost_usd: line.cost_usd, sold_usd: line.sold_usd, pnl_usd: line.pnl_usd }]]]);
    assert.deepEqual([line.cost_usd, line.sold_usd, line.pnl_usd], ["1.00", "3.00", "2.00"]);
    assert.equal((await salesOf("maya", coinOf(P.quiet, "OTHER"))).status, 404);
    assert.equal((await salesOf("nobody", quiet)).status, 404);
    // A transaction names its wallet, so an account that shows none lists no sale.
    await admin.query("UPDATE social_accounts SET sharing_since = NULL WHERE callsign='maya'");
    assert.deepEqual(await (await salesOf("maya", quiet)).json(), { total: 1, sales: [] });
    await admin.query("UPDATE social_accounts SET sharing_since = $1 WHERE callsign='maya'", [new Date(now - DAY)]);
    assert.equal((await traders("?results=nobody")).status, 404);
    // Lists of an earlier pass would add up to an earlier figure.
    await admin.query("UPDATE social_trader_pnl SET live_results = jsonb_set(live_results, '{as_of_ms}', '1')");
    assert.equal((await traders("?results=maya")).status, 404);
    assert.equal((await traders("?results=maya&page=2")).status, 400);
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE callsign='maya'");
    assert.equal((await read("&markets=live")).total, 0);
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE callsign='maya'");
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1 WHERE presale_id=$2", [TEST_SUI_COIN_TYPES[1], P.orbit]);
    // The next pass gives every figure a new price. The markets shown are decided there too, from the history already known.
    const nextPass = async () => {
      clock += TRADER_PNL_PRICE_MS;
      await admin.query("UPDATE blast_infra_fixture.prices SET as_of_ms = $1", [clock]);
      await refresher.tick();
    };
    await nextPass();
    const mixed = (await read("&markets=live")).traders[0]!;
    assert.deepEqual(mixed.holdings?.map(item => item.symbol), ["QUIET"]);
    assert.equal(mixed.portfolio.value_usd, "1.00");
    assert.equal(mixed.holdings?.[0]?.share_bps, 10000);
    assert.deepEqual(mixed.coins.map(item => item.symbol).sort(), ["HALO", "QUIET"]);
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1", [CREATE_TEST_SUI_QUOTE_TYPE]);
    // Her last market is gone from her balances as well: the pass sees that, the round after it reads her history again.
    await nextPass();
    await nextPass();
    for (const suffix of ["", "&markets=live"]) {
      const result = await marketBoard("?search=@maya" + suffix);
      assert.equal((await result.json()).total, 0);
    }
    assert.equal((await read("&markets=live")).total, 0);
    assert.equal((await traders("?markets=wrong")).status, 400);
  }));

test("Traders: every account with history ranks all-time from its last complete figure; none drop when a figure can't be computed; closed accounts leave", { skip }, () =>
  withFixture(async ({ admin, traders, traderPnl, now }) => {
    // 121 named accounts, each a verified $1 buy held at cost; quiet120's was two days ago (outside every window).
    const accounts = Array.from({ length: 121 }, (_, i) => ({ account_id: uuid(3000 + i), callsign: `alltime${String(i).padStart(3, "0")}`, display_name: `All Time ${i}`, wallet: hex((30000 + i).toString(16)) }));
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
      SELECT account_id::uuid, 'did:privy:' || callsign, callsign, display_name, 'x-' || callsign, 'x' || callsign, 'public', to_timestamp($2 / 1000.0), to_timestamp($2 / 1000.0), true
      FROM jsonb_to_recordset($1::jsonb) AS r(account_id text, callsign text, display_name text)`, [JSON.stringify(accounts), now - 3 * DAY]);
    await admin.query(`INSERT INTO social_account_wallets (account_id, address, verified_at)
      SELECT account_id::uuid, wallet, to_timestamp($2 / 1000.0) FROM jsonb_to_recordset($1::jsonb) AS r(account_id text, wallet text)`, [JSON.stringify(accounts), now - 3 * DAY]);
    await admin.query(`INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms)
      SELECT wallet, $2 FROM jsonb_to_recordset($1::jsonb) AS r(wallet text)`, [JSON.stringify(accounts), now]);
    await seedChainRead(admin, {
      activity: accounts.map(({ wallet }, i) => buy(wallet, QUIET, 1, i === 120 ? now - 2 * DAY : now - 2 * HOUR - i * 1000)),
      coin_balances: accounts.map(({ wallet }) => ({ coin_type: coinOf(P.quiet, "QUIET"), owner: wallet, balance: "20000000000", updated_checkpoint: checkpoint })),
      prices: [{ coin_type: coinOf(P.quiet, "QUIET"), usd_price: "0.05", as_of_ms: now, source: "pool" }],
    });
    await seedTradeReceipts(admin);

    let clock = now;
    const refresher = traderPnl(() => clock);
    const first = await refresher.tick();
    assert.equal(first.stale_left, 0, "one tick reaches every listable account");
    assert.ok(first.ranked >= 122, JSON.stringify(first));

    const start = performance.now();
    const top = await ok<HomeTradersPage>(await traders("?limit=50"), "home-traders-page", "public, s-maxage=10");
    const storedMs = performance.now() - start;
    // All-time and uncapped: past the old 100-candidate cap, and outside the window, every one is listed.
    assert.equal(top.global_total, top.total);
    assert.ok(top.global_total >= 122, String(top.global_total));
    for (const search of ["@alltime099", "@alltime120", "@maya"]) {
      const page = await ok<HomeTradersPage>(await traders(`?search=${search}`), "home-traders-page", "public, s-maxage=10");
      assert.deepEqual([page.total, page.global_total, keysOf(page.traders)], [1, top.global_total, [`c:${search.slice(1)}`]], search);
      assert.equal(page.traders[0]!.pnl_as_of_ms, now);
    }
    // The window only scopes row details: the hour's board ranks the same accounts.
    const hour = await ok<HomeTradersPage>(await traders("?window=1h&limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([hour.window, hour.global_total], ["1h", top.global_total]);
    // Equal figures share a rank and keep one stable order across pages.
    const zero = top.traders.filter((row) => row.portfolio.pnl_usd === "0.00");
    assert.ok(zero.length > 1 && zero.every((row) => row.rank === zero[0]!.rank));
    const pages = [];
    for (let page = 1; page <= Math.ceil(top.global_total / 50); page += 1) pages.push(...(await ok<HomeTradersPage>(await traders(`?limit=50&page=${page}`), "home-traders-page", "public, s-maxage=10")).traders);
    assert.equal(new Set(keysOf(pages)).size, top.global_total);
    // A wallet finds no account, whole or in part: wallet links are private.
    for (const search of [accounts[42]!.wallet, accounts[42]!.wallet.slice(0, 12), "0x"]) {
      const byWallet = await ok<HomeTradersPage>(await traders(`?search=${search}`), "home-traders-page", "public, s-maxage=10");
      assert.deepEqual([byWallet.total, byWallet.traders], [0, []], search);
    }

    // A wallet stops syncing: its figure can't be computed now, so the account keeps its last one and its time.
    await admin.query("DELETE FROM blast_infra_fixture.wallet_sync WHERE owner = $1", [accounts[7]!.wallet]);
    // The next pass: the other accounts' figures are computed again.
    clock = now + TRADER_PNL_PRICE_MS;
    await admin.query("UPDATE blast_infra_fixture.prices SET as_of_ms = $1", [clock]);
    const second = await refresher.tick();
    assert.ok(second.kept >= 1, JSON.stringify(second));
    const kept = await ok<HomeTradersPage>(await traders("?search=@alltime007"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([kept.total, kept.traders[0]?.portfolio.pnl_usd, kept.traders[0]?.pnl_as_of_ms], [1, "0.00", now]);
    const fresh = await ok<HomeTradersPage>(await traders("?search=@alltime008"), "home-traders-page", "public, s-maxage=10");
    assert.equal(fresh.traders[0]?.pnl_as_of_ms, clock);

    // A closed account (0171: private) leaves the board on the next read, without waiting for a tick.
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accounts[9]!.account_id]);
    const closed = await ok<HomeTradersPage>(await traders("?search=@alltime009"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([closed.total, closed.global_total], [0, top.global_total - 1]);
    const past = await ok<HomeTradersPage>(await traders("?limit=50&page=99"), "home-traders-page", "public, s-maxage=10");
    assert.equal(past.page, Math.ceil((top.global_total - 1) / 50));
    console.log(`Traders leaderboard from stored figures, ${top.global_total} accounts: page read ${Math.round(storedMs)}ms; first tick priced ${first.priced} in ${first.elapsed_ms}ms (local disposable PostgreSQL)`);
  }));

test("Traders refresher: long histories are read alone and ranked, one too long for that is reported and keeps its figure, and a first trade is retried", { skip }, () =>
  withFixture(async ({ admin, traders, traderPnl, now }) => {
    await seedTradeReceipts(admin);
    const maya = (await admin.query<{ account_id: string }>("SELECT account_id::text FROM social_account_identities WHERE callsign = 'maya'")).rows[0]!.account_id;
    // A group read takes two rows per wallet: Maya's first wallet has three trades, so she is read alone.
    let clock = now;
    const first = await traderPnl(() => clock, { group: 2, long: 1_000 }).tick();
    assert.ok(first.long_histories >= 1 && first.over_limit.length === 0, JSON.stringify(first));
    const ranked = await ok<HomeTradersPage>(await traders("?search=@maya"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([ranked.total, ranked.traders[0]?.pnl_as_of_ms], [1, now]);
    // Two wallets, one digest: the SQL digest and the refresher's agree, so a fresh row is not due as changed.
    const digest = await admin.query<{ same: boolean }>(`SELECT t.wallets_digest = (
        SELECT md5(string_agg(DISTINCT o.address COLLATE "C", ',' ORDER BY o.address COLLATE "C")) FROM social_wallet_owners o WHERE o.account_id = t.account_id
      ) AS same, (SELECT count(*) FROM social_wallet_owners o WHERE o.account_id = t.account_id)::int AS wallets
      FROM social_trader_pnl t WHERE t.account_id = $1`, [maya]);
    assert.deepEqual(digest.rows[0], { same: true, wallets: 2 });

    // A long read that also takes two rows: over every bound, reported, and her last figure stays.
    clock = now + 30_000;
    const second = await traderPnl(() => clock, { group: 2, long: 2 }).tick();
    assert.ok(second.over_limit.includes(maya), JSON.stringify(second));
    // (A query the route has not cached yet.)
    const kept = await ok<HomeTradersPage>(await traders("?search=maya"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([kept.total, kept.traders[0]?.pnl_as_of_ms], [1, now]);

    // An account with no history yet trades, but its figure can't be computed (its wallet isn't synced):
    // it goes back to pending with no digest, so it is retried within minutes, not hours.
    const fresh = { account_id: uuid(4100), wallet: hex("41a0") };
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
      VALUES ($1, 'did:privy:fresh', 'fresh', 'Fresh', 'x-fresh', 'xfresh', 'public', to_timestamp($2 / 1000.0), to_timestamp($2 / 1000.0), true)`, [fresh.account_id, now - DAY]);
    await admin.query("INSERT INTO social_account_wallets (account_id, address, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [fresh.account_id, fresh.wallet, now - DAY]);
    await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms) VALUES ($1, $2)", [fresh.wallet, now]);
    clock = now + 60_000;
    const refresher = traderPnl(() => clock);
    await refresher.tick();
    const state = async () => (await admin.query<{ state: string; wallets_digest: string }>("SELECT state, wallets_digest FROM social_trader_pnl WHERE account_id = $1", [fresh.account_id])).rows[0];
    assert.equal((await state())?.state, "no_history");
    await admin.query("DELETE FROM blast_infra_fixture.wallet_sync WHERE owner = $1", [fresh.wallet]);
    await seedChainRead(admin, { activity: [buy(fresh.wallet, QUIET, 1, clock - 5_000)] });
    clock = now + 90_000;
    await refresher.tick();
    assert.deepEqual(await state(), { state: "pending", wallets_digest: "" });
  }));

test("Traders refresher: a history kept in memory gives the figures a full read gives, and news is read at once", { skip }, () =>
  withFixture(async ({ admin, traderPnl, now }) => {
    // Several thousand trades; a holder reward; coins somebody sent; two linked wallets.
    const people = ["heavy", "rewarded", "gifted", "linked"].map((callsign, i) => ({ account_id: uuid(5000 + i), callsign, wallets: [hex((50000 + i).toString(16)), ...(callsign === "linked" ? [hex("c3ff")] : [])] }));
    const [heavy, rewarded, gifted, linked] = people.map((person) => person.wallets) as [string[], string[], string[], string[]];
    for (const { account_id, callsign, wallets } of people) {
      await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
        VALUES ($1, 'did:privy:' || $2::text, $2, $2, 'x-' || $2::text, 'x' || $2::text, 'public', to_timestamp($3 / 1000.0), to_timestamp($3 / 1000.0), true)`, [account_id, callsign, now - 3 * DAY]);
      for (const wallet of wallets) {
        await admin.query("INSERT INTO social_account_wallets (account_id, address, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [account_id, wallet, now - 3 * DAY]);
        await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms) VALUES ($1, $2)", [wallet, now]);
      }
    }
    const quiet = coinOf(P.quiet, "QUIET");
    const old = now - 2 * HOUR;
    const trades = Array.from({ length: 3_000 }, (_, i) => (i % 3 === 2 ? sell : buy)(heavy[0]!, i % 2 ? QUIET : ORBIT, i % 3 === 2 ? 0.9 : 1.1, old + i));
    const heldBy = (coin: string) => trades.reduce((sum, row) => row.coin_type !== coin ? sum : row.kind === "trade_buy" ? sum + BigInt(row.coin_amount!) : sum - BigInt(row.coin_amount!), 0n);
    const holds = (owner: string, balance: bigint, coin_type = quiet) => ({ coin_type, owner, balance: String(balance), updated_checkpoint: checkpoint });
    const ATOMS = 1_000_000_000n;
    await seedChainRead(admin, {
      activity: [...trades, buy(rewarded[0]!, QUIET, 1, old), buy(gifted[0]!, QUIET, 1, old), buy(linked[0]!, QUIET, 1, old), buy(linked[1]!, QUIET, 2, old), sell(linked[1]!, QUIET, 1, old + 1)],
      coin_balances: [holds(heavy[0]!, heldBy(quiet)), holds(heavy[0]!, heldBy(coinOf(P.orbit, "ORBIT")), coinOf(P.orbit, "ORBIT")), holds(rewarded[0]!, 27n * ATOMS), holds(gifted[0]!, 25n * ATOMS), holds(linked[0]!, 20n * ATOMS), holds(linked[1]!, 20n * ATOMS)],
      prices: [{ coin_type: quiet, usd_price: "0.05", as_of_ms: now, source: "pool" }],
    });
    await seedTradeReceipts(admin);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults (vault_id, meme_type, venue_type, pool_id, quote_type, created_checkpoint, origin_id) VALUES ('history-vault', $1, 'pool', 'history-pool', $2, 1, 'history-origin')`, [quiet, QUOTE]);
    await admin.query("INSERT INTO blast_infra_fixture.vault_rounds VALUES ('history-round', 'history-vault', 1)");
    await admin.query(`INSERT INTO blast_infra_fixture.vault_reward_payouts VALUES ('history-round', 0, 'history-vault', $1, 7000000000, 0, 60000, 0, 0, $2, 'history-payout', NULL)`, [rewarded[0], old + 2]);
    const moved = (owner: string, received: bigint, sent: bigint, at: number, digest: string, cp: number) => admin.query(
      "INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES ($1, $2, $3, 0, $4, $5, NULL, $6, $7, false)", [owner, quiet, cp, at, digest, String(received), String(sent)]);
    await moved(rewarded[0]!, 7n * ATOMS, 0n, old + 2, "history-payout", 60_000);
    await moved(gifted[0]!, 5n * ATOMS, 0n, old + 3, "history-gift", 60_001);

    let clock = now;
    const keeping = traderPnl(() => clock);
    const stored = async () => (await admin.query<{ callsign: string }>(`SELECT i.callsign, t.state, t.pnl_usd::text, t.value_usd::text, t.holdings, t.live_markets - 'computed_ms' AS live_markets, t.live_holdings
      FROM social_trader_pnl t JOIN social_account_identities i USING (account_id) WHERE i.callsign = ANY($1) ORDER BY i.callsign`, [people.map((person) => person.callsign)])).rows;
    /** The figures from what `keeping` knows, and what a process that knows nothing makes of the same moment. */
    const both = async () => {
      const start = performance.now();
      const tick = await keeping.tick();
      const ms = Math.round(performance.now() - start);
      const kept = await stored();
      await traderPnl(() => clock).tick();
      return { tick, ms, kept, full: await stored() };
    };
    const priceAt = (usd: string) => admin.query("UPDATE blast_infra_fixture.prices SET usd_price = $1, as_of_ms = $2", [usd, clock]);
    const figure = (rows: readonly { callsign: string }[], callsign: string) => (rows.find((row) => row.callsign === callsign) as unknown as { pnl_usd: string }).pnl_usd;

    const first = await both();
    assert.ok(first.tick.history_reads >= people.length, JSON.stringify(first.tick));
    // 20 bought for $1; 7 more came free and count as profit, 5 somebody sent do not.
    assert.deepEqual([figure(first.kept, "rewarded"), figure(first.kept, "gifted")], ["0.35", "0.00"]);

    // Past the last trades of the fixture's own accounts, which are read again for a few minutes.
    clock += TRADER_PNL_PRICE_MS;
    await keeping.tick();
    clock += TRADER_PNL_PRICE_MS;
    await priceAt("0.0713");
    const priced = await both();
    // A new price reads no history. Any account may have its hourly turn now, a few at most.
    assert.ok(priced.tick.history_reads * 2 < priced.tick.priced, JSON.stringify(priced.tick));
    assert.deepEqual(priced.kept, priced.full);
    for (const { callsign } of people) assert.notEqual(figure(priced.kept, callsign), figure(first.kept, callsign), callsign);

    // One sells, one sends coins away: the sale shows on the next tick, the transfer on the tick after the next price.
    await admin.query("UPDATE blast_infra_fixture.coin_balances SET balance = balance - 10000000000 WHERE coin_type = $1 AND owner = ANY($2)", [quiet, [linked[0], gifted[0]]]);
    await seedChainRead(admin, { activity: [sell(linked[0]!, QUIET, 0.5, clock, { checkpoint: 60_010, digest: "history-sale" })] });
    await moved(linked[0]!, 0n, 10n * ATOMS, clock, "history-sale", 60_010);
    await moved(gifted[0]!, 0n, 10n * ATOMS, clock, "history-sent", 60_011);
    clock += 30_000;
    assert.ok((await keeping.tick()).history_reads >= 1);
    assert.notEqual(figure(await stored(), "linked"), figure(priced.kept, "linked"));
    clock += TRADER_PNL_PRICE_MS;
    await priceAt("0.0713");
    await keeping.tick();
    clock += 30_000;
    const after = await both();
    assert.deepEqual(after.kept, after.full);
    assert.notEqual(figure(after.kept, "gifted"), figure(priced.kept, "gifted"));
    console.log(`Traders refresher, one wallet with ${trades.length} trades: a tick that reads every history ${first.ms}ms, one that knows them ${priced.ms}ms (local disposable PostgreSQL)`);
  }));

test("Traders refresher: receipts a few blocks behind give a figure to a wallet proven unchanged since, and to no other", { skip }, () =>
  withFixture(async ({ admin, traderPnl, now }) => {
    const person = { account_id: uuid(5100), callsign: "behind", wallet: hex("c4ff") };
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
      VALUES ($1, 'did:privy:behind', $2, $2, 'x-behind', 'xbehind', 'public', to_timestamp($3 / 1000.0), to_timestamp($3 / 1000.0), true)`, [person.account_id, person.callsign, now - 3 * DAY]);
    await admin.query("INSERT INTO social_account_wallets (account_id, address, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [person.account_id, person.wallet, now - 3 * DAY]);
    await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms) VALUES ($1, $2)", [person.wallet, now]);
    const quiet = coinOf(P.quiet, "QUIET");
    await seedChainRead(admin, {
      activity: [buy(person.wallet, QUIET, 1, now - 2 * HOUR)],
      coin_balances: [{ coin_type: quiet, owner: person.wallet, balance: "20000000000", updated_checkpoint: checkpoint }],
      prices: [{ coin_type: quiet, usd_price: "0.10", as_of_ms: now, source: "pool" }],
    });
    // The receipts reach 100,000; the wallet's snapshot and the market are three blocks further.
    await seedTradeReceipts(admin, 100_000);
    await admin.query(advanceWatermark(100_003));
    await admin.query(advanceWatermark(100_003, 0, "presale"));
    await admin.query("UPDATE blast_infra_fixture.wallet_sync SET checkpoint = 100003");
    const stored = async () => (await admin.query<{ state: string; pnl_usd: string | null; computed_ms: string | null }>("SELECT state, pnl_usd::text, computed_ms::text FROM social_trader_pnl WHERE account_id = $1", [person.account_id])).rows[0];

    await traderPnl(() => now).tick();
    assert.deepEqual(await stored(), { state: "pending", pnl_usd: null, computed_ms: null });

    // Nothing in the wallet changed after the receipts' block, so its figure at that block is complete.
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_wallets VALUES ($1, 100000, $2)", [person.wallet, now]);
    await traderPnl(() => now + 1_000).tick();
    const ranked = { state: "ranked", pnl_usd: "1.00", computed_ms: String(now + 1_000) };
    assert.deepEqual(await stored(), ranked);

    // It trades past that block: the figure waits for the receipts, even if the proof was read a moment too early.
    await seedChainRead(admin, { activity: [buy(person.wallet, QUIET, 1, now, { checkpoint: 100_001 })] });
    await traderPnl(() => now + 2_000).tick();
    assert.deepEqual(await stored(), ranked);
  }));

test("Traders refresher: coins that come back in the same transaction count as held ones, before and after the receipts show it", { skip }, () =>
  withFixture(async ({ admin, traderPnl, now }) => {
    const quiet = coinOf(P.quiet, "QUIET");
    const people = ["holder", "mover"].map((callsign, i) => ({ account_id: uuid(5200 + i), callsign, wallet: hex(`c5f${i}`) }));
    const mover = people[1]!.wallet;
    for (const { account_id, callsign, wallet } of people) {
      await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
        VALUES ($1, 'did:privy:' || $2::text, $2, $2, 'x-' || $2::text, 'x' || $2::text, 'public', to_timestamp($3 / 1000.0), to_timestamp($3 / 1000.0), true)`, [account_id, callsign, now - 3 * DAY]);
      await admin.query("INSERT INTO social_account_wallets (account_id, address, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [account_id, wallet, now - 3 * DAY]);
      await admin.query("INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms) VALUES ($1, $2)", [wallet, now]);
    }
    // Both bought 20 for $1.
    await seedChainRead(admin, {
      activity: people.map(({ wallet }) => buy(wallet, QUIET, 1, now - 2 * HOUR)),
      coin_balances: people.map(({ wallet }) => ({ coin_type: quiet, owner: wallet, balance: "20000000000", updated_checkpoint: checkpoint })),
      prices: [{ coin_type: quiet, usd_price: "0.05", as_of_ms: now, source: "pool" }],
    });
    await seedTradeReceipts(admin);
    let clock = now;
    const figures = async (usd: string) => {
      await admin.query("UPDATE blast_infra_fixture.prices SET usd_price = $1, as_of_ms = $2", [usd, clock]);
      // A process that knows no history, as after a restart: every figure comes from a full read.
      await traderPnl(() => clock).tick();
      const { rows } = await admin.query<{ callsign: string; pnl_usd: string | null }>("SELECT i.callsign, t.pnl_usd::text FROM social_trader_pnl t JOIN social_account_identities i USING (account_id) WHERE i.callsign IN ('holder', 'mover')");
      return Object.fromEntries(rows.map((row) => [row.callsign, row.pnl_usd]));
    };
    assert.deepEqual(await figures("0.05"), { holder: "0.00", mover: "0.00" });

    // At 100,002 the mover's 20 leave and come back in one transaction. Its receipt is not there yet.
    const trail = async (receipts: number) => {
      await admin.query(advanceWatermark(100_003));
      await admin.query(advanceWatermark(100_003, 0, "presale"));
      await admin.query("UPDATE blast_infra_fixture.wallet_sync SET checkpoint = 100003");
      await admin.query("UPDATE blast_infra_fixture.pnl_receipt_coverage SET through_checkpoint = $1", [receipts]);
      await admin.query("TRUNCATE blast_infra_fixture.pnl_receipt_wallets");
      if (receipts < 100_003) for (const { wallet } of people) await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_wallets VALUES ($1, $2, $3)", [wallet, receipts, now]);
    };
    await trail(100_000);
    clock += 1_000;
    assert.deepEqual(await figures("0.10"), { holder: "1.00", mover: "1.00" }, "the same profit");
    clock += 1_000;
    assert.deepEqual(await figures("0.02"), { holder: "-0.60", mover: "-0.60" }, "the same loss");
    clock += 1_000;
    assert.deepEqual(await figures("0.10"), { holder: "1.00", mover: "1.00" });

    // The receipts arrive.
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES ($1, $2, 100002, 0, $3, 'round', NULL, 20000000000, 20000000000, false)", [mover, quiet, now]);
    await trail(100_003);
    clock += 1_000;
    assert.deepEqual(await figures("0.06"), { holder: "0.20", mover: "0.20" }, "they are the same coins, so the total goes on as for a holder");
  }));

test("Traders: the stored ranking serves a 5,000-account board's pages and searches inside its latency budget", { skip }, () =>
  withFixture(async ({ admin, traders, now }) => {
    const count = 5_000;
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'did:privy:load' || n, 'load' || n, 'Load ' || n, 'x-load' || n, 'xload' || n,
        'public', now(), now(), true FROM generate_series(1, $1::int) n`, [count]);
    await admin.query(`INSERT INTO social_account_wallets (account_id, address, verified_at)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, '0x' || lpad(to_hex(900000 + n), 64, '0'), now() FROM generate_series(1, $1::int) n`, [count]);
    // Figures from -$2,500 to +$2,500 in $1 steps, every tenth one tied with its neighbour.
    await admin.query(`INSERT INTO social_trader_pnl (account_id, state, pnl_usd, value_usd, holdings, holdings_total, wallets_digest, computed_ms, attempted_ms)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'ranked', (n - $1::int / 2 - (CASE WHEN n % 10 = 0 THEN 1 ELSE 0 END))::numeric, '10.00', '[]', 0,
        md5('0x' || lpad(to_hex(900000 + n), 64, '0')), $2::bigint, $2::bigint FROM generate_series(1, $1::int) n`, [count, now]);
    const timings: number[] = [];
    const queries = ["?limit=50", "?limit=50&page=40", "?limit=50&page=100", "?search=Load%204242", "?search=%40load77"];
    let first: HomeTradersPage | undefined;
    for (let round = 0; round < 10; round += 1) {
      for (const query of queries) {
        const start = performance.now();
        const page = await ok<HomeTradersPage>(await traders(query), "home-traders-page", "public, s-maxage=10");
        timings.push(performance.now() - start);
        first ??= page;
      }
    }
    assert.ok(first!.global_total >= count, String(first!.global_total));
    assert.equal(first!.traders[0]!.rank, 1);
    const sorted = [...timings].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)]!;
    const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
    console.log(`Traders leaderboard, ${count} stored accounts, ${timings.length} reads (pages and searches): p50 ${p50.toFixed(1)}ms, p95 ${p95.toFixed(1)}ms (route, local disposable PostgreSQL)`);
    assert.ok(p95 < 500, `p95 ${p95}ms`);
  }));

/** `social.account_pnl_rank` lines for one test (the suite turns metrics off), and the warn lines beside them. */
function captureRankMetrics(t: TestContext): { metrics: () => Record<string, unknown>[]; warnings: () => Record<string, unknown>[] } {
  const info: string[] = [];
  const warn: string[] = [];
  const previous = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = previous;
  });
  t.mock.method(console, "info", (line: string) => { info.push(String(line)); });
  t.mock.method(console, "warn", (line: string) => { warn.push(String(line)); });
  const parse = (lines: string[]) => lines.flatMap((line) => {
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      return value.metric === "social.account_pnl_rank" ? [value] : [];
    } catch { return []; }
  });
  return { metrics: () => parse(info), warnings: () => parse(warn) };
}

/** A page without its read's wall-clock lag, to compare two reads of one board. */
const withoutLag = (page: HomeTradersPage) => ({ ...page, as_of: { ...page.as_of, lag_ms: 0 } });

/** The board's stored ranking for the fixture's public accounts: everyone ranked $1 apart, maya with holdings. */
async function storeFixtureRanking(admin: Pool, now: number): Promise<void> {
  await admin.query(`INSERT INTO social_trader_pnl (account_id, state, pnl_usd, value_usd, holdings, holdings_total, wallets_digest, computed_ms, attempted_ms)
    SELECT a.account_id, 'ranked', (10 - row_number() OVER (ORDER BY a.account_id))::numeric, CASE WHEN a.account_id = $2::uuid THEN 12.34 END, '[]',
      CASE WHEN a.account_id = $2::uuid THEN 3 ELSE 0 END, '', $1::bigint, $1::bigint
    FROM social_accounts a`, [now, A.maya]);
}

test("Traders, blast-infra's ranking switched on but its view absent: the stored ranking serves, the same page, and the fallback is reported", { skip }, (t) =>
  withFixture(async ({ admin, traders, tradersInfra, now }) => {
    const { metrics } = captureRankMetrics(t);
    await storeFixtureRanking(admin, now);
    for (const query of ["?limit=50", "?search=@leo", "?limit=2&page=2"]) {
      const stored = await ok<HomeTradersPage>(await traders(query), "home-traders-page", "public, s-maxage=10");
      const infra = await ok<HomeTradersPage>(await tradersInfra(query), "home-traders-page", "public, s-maxage=10");
      assert.deepEqual(withoutLag(infra), withoutLag(stored), query);
    }
    assert.ok((await traders("?limit=50")).ok);
    // One line per probe (30 s), not per request; the switched-off route never probes.
    assert.deepEqual(metrics().map(({ surface, outcome, reason }) => ({ surface, outcome, reason })),
      [{ surface: "board", outcome: "fallback", reason: "view_missing" }]);
  }));

test("Traders on blast-infra's ranking: listed accounts ranked among themselves by the figure shown, ties kept, searched and paged; holdings from the stored rows; a dropped view falls back", { skip }, (t) =>
  withFixture(async ({ admin, traders, tradersInfra, web, now }) => {
    const { metrics, warnings } = captureRankMetrics(t);
    await storeFixtureRanking(admin, now);
    await createAccountPnlRank(admin);
    // The account join is on `account_id::text`: infra's entity for an account is its lowercase uuid.
    assert.equal((await admin.query<{ id: string }>("SELECT account_id::text AS id FROM social_accounts WHERE account_id = $1", [A.maya])).rows[0]!.id, A.maya);
    const asOf = now - 45_000;
    await seedAccountPnlRank(admin, [
      // Two listed accounts tie on infra's unrounded figure (they print the same cents).
      { entity: A.maya, realized_usd: "300.004", unrealized_usd: "199.999", as_of_ms: asOf },
      { entity: A.leo, realized_usd: "500.003", as_of_ms: asOf },
      // Incomplete: served as it is, ranked by its figure.
      { entity: A.jules, realized_usd: "40", unrealized_usd: "60", complete: false, as_of_ms: asOf },
      { entity: A.satoshi, realized_usd: "-50.5", as_of_ms: asOf },
      // Outrank everyone but are not shown, and leave no gap: an unlisted account, a lone wallet, and an
      // account infra still lists that is private here.
      { entity: A.late, listed: false, realized_usd: "10000", as_of_ms: asOf },
      { entity: W.anon, entity_kind: "wallet", realized_usd: "9000", as_of_ms: asOf },
      { entity: A.priv, realized_usd: "8000", as_of_ms: asOf },
    ]);
    const page = await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual(page.traders.map((row) => [row.key, row.rank, row.portfolio.pnl_usd, row.pnl_as_of_ms]), [
      ["c:maya", 1, "500.00", asOf],
      ["c:leo", 1, "500.00", asOf],
      ["c:jules", 3, "100.00", asOf],
      ["c:satoshi", 4, "-50.50", asOf],
    ]);
    assert.deepEqual([page.total, page.global_total, page.page], [4, 4, 1]);
    // Holdings and value are the stored row's; an account with none there has none.
    const [maya, leo] = page.traders;
    assert.deepEqual([maya!.portfolio.value_usd, maya!.holdings, maya!.holdings_total], ["12.34", [], 3]);
    await admin.query("DELETE FROM social_trader_pnl WHERE account_id = $1", [A.leo]);
    const bare = await ok<HomeTradersPage>(await tradersInfra("?search=@leo"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([bare.traders[0]!.portfolio.value_usd, bare.traders[0]!.holdings, bare.traders[0]!.holdings_total, bare.traders[0]!.rank], [null, [], 0, leo!.rank]);
    // Search keeps the board's rank and matches name, callsign and X handle, never a linked wallet (in part
    // or in full: either would tell anyone which account owns an address); a page past the end is the last page.
    const searches: readonly [string, string[]][] = [
      ["?search=Name%20jules", ["c:jules"]], ["?search=%40SATOSHI", ["c:satoshi"]],
      [`?search=${W.mayaB.slice(-6).toUpperCase()}`, []], [`?search=${W.mayaB}`, []],
      ["?search=%40priv", []], ["?search=%40ben", []],
    ];
    for (const [query, keys] of searches) {
      const found = await ok<HomeTradersPage>(await tradersInfra(query), "home-traders-page", "public, s-maxage=10");
      assert.deepEqual([keysOf(found.traders), found.global_total], [keys, 4], query);
    }
    assert.equal((await ok<HomeTradersPage>(await tradersInfra("?search=Name%20jules"), "home-traders-page", "public, s-maxage=10")).traders[0]!.rank, 3);
    const second = await ok<HomeTradersPage>(await tradersInfra("?limit=3&page=2"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([second.page, keysOf(second.traders)], [2, ["c:satoshi"]]);
    const past = await ok<HomeTradersPage>(await tradersInfra("?limit=3&page=9"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([past.page, keysOf(past.traders)], [2, ["c:satoshi"]]);
    // Home's pro traders on the same basis: the listed accounts in profit, best first.
    assert.deepEqual(await readInfraProfitableTraders(web, 1_000), [A.maya, A.leo, A.jules]);
    // An account closed here leaves on the next read, though infra still lists it.
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [A.satoshi]);
    const closed = await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([keysOf(closed.traders), closed.global_total], [["c:maya", "c:leo", "c:jules"], 3]);
    // The switched-off route still serves the stored ranking.
    const stored = await ok<HomeTradersPage>(await traders("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.notDeepEqual(keysOf(stored.traders), keysOf(closed.traders));
    assert.deepEqual(metrics().map(({ surface, outcome, age_ms, missing }) => ({ surface, outcome, age_ms, missing })), [{ surface: "board", outcome: "infra", age_ms: 45_000, missing: 4 }]);
    assert.deepEqual(warnings(), []);

    // A writer more than five minutes behind is still served, with the stale alert.
    await seedAccountPnlRank(admin, [{ entity: A.maya, realized_usd: "1", as_of_ms: now - 6 * MINUTE }]);
    resetAccountPnlRankProbe();
    const old = await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual(old.traders.map((row) => [row.key, row.pnl_as_of_ms]), [["c:maya", now - 6 * MINUTE]]);
    assert.deepEqual(metrics().slice(1).map(({ outcome, age_ms }) => ({ outcome, age_ms })), [{ outcome: "infra", age_ms: 6 * MINUTE }, { outcome: "stale", age_ms: 6 * MINUTE }]);
    assert.deepEqual(warnings().map(({ surface, outcome, age_ms }) => ({ surface, outcome, age_ms })), [{ surface: "board", outcome: "stale", age_ms: 6 * MINUTE }]);

    // Infra rolls back while this process still holds a fresh probe: the read fails, this request is the stored ranking's.
    await dropAccountPnlRank(admin);
    const after = await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual(withoutLag(after), withoutLag(await ok<HomeTradersPage>(await traders("?limit=50"), "home-traders-page", "public, s-maxage=10")));
    assert.deepEqual(metrics().at(-1), { ...metrics().at(-1), surface: "board", outcome: "fallback", reason: "view_missing" });
    // And until the next probe it stays there without trying the view again.
    const count = metrics().length;
    await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.equal(metrics().length, count);
  }));

test("Traders with blast-infra's ranking switched off: no read names its view, even where it exists", { skip }, () =>
  withFixture(async ({ admin, web, now }) => {
    await storeFixtureRanking(admin, now);
    await createAccountPnlRank(admin);
    await seedAccountPnlRank(admin, [{ entity: A.maya, realized_usd: "1", as_of_ms: now }]);
    for (const [infraRank, named] of [[undefined, false], [false, false], [true, true]] as const) {
      resetAccountPnlRankProbe();
      const texts: string[] = [];
      const recorded: ReadableDatabase = { read: (sql, values, rowMode) => { texts.push(sql); return web.read(sql, values, rowMode); } };
      const page = await readHomeTraders(recorded, "24h", { nowMs: now, hiddenKinds: [], terms: null, infraRank, portfolios: { db: recorded, wallets: { wallets: async () => [] } } }, { search: "", page: 1, limit: 50 });
      assert.ok(page.traders.length > 0);
      assert.equal(texts.some((sql) => sql.includes("account_pnl_rank")), named, String(infraRank));
    }
  }));

test("Traders on blast-infra's ranking: a view the web may not read, or without a column the board needs, keeps the stored ranking; an extra column changes nothing", { skip }, (t) =>
  withFixture(async ({ admin, traders, tradersInfra, now }) => {
    const { metrics } = captureRankMetrics(t);
    await storeFixtureRanking(admin, now);
    await createAccountPnlRank(admin);
    await seedAccountPnlRank(admin, [A.maya, A.leo, A.jules, A.late, A.satoshi, A.cy, A.ben, A.solo].map((entity, index) => ({ entity, realized_usd: String(1_000 + index), as_of_ms: now })));
    const read = async (route: typeof traders) => withoutLag(await ok<HomeTradersPage>(await route("?limit=50"), "home-traders-page", "public, s-maxage=10"));
    assert.equal((await read(tradersInfra)).traders[0]!.key, "c:solo");
    // A column this code does not know changes nothing.
    await admin.query("CREATE OR REPLACE VIEW chain_read_v1.account_pnl_rank AS SELECT r.*, true AS added FROM blast_infra_fixture.account_pnl_ranks r");
    resetAccountPnlRankProbe();
    assert.equal((await read(tradersInfra)).traders[0]!.key, "c:solo");
    assert.equal(metrics().at(-1)!.outcome, "infra");
    for (const [change, reason, cause] of [
      ["REVOKE SELECT ON chain_read_v1.account_pnl_rank FROM blast_web", "no_privilege", undefined],
      ["GRANT SELECT ON chain_read_v1.account_pnl_rank TO blast_web; ALTER VIEW chain_read_v1.account_pnl_rank RENAME COLUMN listed TO shown", "read_failed", "42703"],
    ] as const) {
      await admin.query(change);
      resetAccountPnlRankProbe();
      assert.deepEqual(await read(tradersInfra), await read(traders), reason);
      assert.deepEqual((({ outcome, reason: why, cause: code }) => [outcome, why, code])(metrics().at(-1)!), ["fallback", reason, cause]);
    }
  }));

test("Traders on blast-infra's ranking: a view with no listed account yet keeps the stored ranking", { skip }, (t) =>
  withFixture(async ({ admin, traders, tradersInfra, now }) => {
    const { metrics } = captureRankMetrics(t);
    await storeFixtureRanking(admin, now);
    await createAccountPnlRank(admin);
    await seedAccountPnlRank(admin, [{ entity: W.anon, entity_kind: "wallet", realized_usd: "9000", as_of_ms: now }]);
    assert.deepEqual(withoutLag(await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10")),
      withoutLag(await ok<HomeTradersPage>(await traders("?limit=50"), "home-traders-page", "public, s-maxage=10")));
    assert.deepEqual(metrics().map(({ outcome, reason }) => ({ outcome, reason })), [{ outcome: "fallback", reason: "empty" }]);
  }));

test("Traders on blast-infra's ranking: an account infra has no figure for keeps its stored one, or is left out, never shown as 0 or counted missing", { skip }, (t) =>
  withFixture(async ({ admin, tradersInfra, web, now }) => {
    const { metrics } = captureRankMetrics(t);
    const stored = now - HOUR;
    const asOf = now - 45_000;
    await storeFixtureRanking(admin, stored);
    await createAccountPnlRank(admin);
    const figure = (id: string, pnl: string) => admin.query("UPDATE social_trader_pnl SET pnl_usd = $2 WHERE account_id = $1", [id, pnl]);
    await figure(A.jules, "75.25");
    await figure(A.satoshi, "20.10");
    await figure(A.solo, "-3.00");
    // Priced by neither side: the stored ranking has no figure for these two.
    await admin.query("UPDATE social_trader_pnl SET state = 'pending', pnl_usd = NULL, computed_ms = NULL WHERE account_id = ANY($1::uuid[])", [[A.cy, A.ben]]);
    const row = { as_of_ms: asOf };
    await seedAccountPnlRank(admin, [
      { ...row, entity: A.maya, realized_usd: "50", complete: false },
      { ...row, entity: A.leo, realized_usd: "60.004" },
      { ...row, entity: A.jules, realized_usd: "0", complete: false },
      { ...row, entity: A.satoshi, realized_usd: null, complete: false },
      { ...row, entity: A.cy, realized_usd: "0", complete: false },
      { ...row, entity: A.ben, realized_usd: null, complete: false },
      // A complete book's 0 is a real one.
      { ...row, entity: A.late, realized_usd: "0" },
      { ...row, entity: A.solo, realized_usd: null },
    ]);
    const page = await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual(page.traders.map((trader) => [trader.key, trader.rank, trader.portfolio.pnl_usd, trader.pnl_as_of_ms]), [
      ["c:jules", 1, "75.25", stored],
      ["c:leo", 2, "60.00", asOf],
      ["c:maya", 3, "50.00", asOf],
      ["c:satoshi", 4, "20.10", stored],
      ["c:late", 5, "0.00", asOf],
      ["c:solo", 6, "-3.00", stored],
    ]);
    assert.deepEqual([page.total, page.global_total], [6, 6]);
    const paged = await ok<HomeTradersPage>(await tradersInfra("?limit=2&page=2"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([keysOf(paged.traders), paged.global_total], [["c:maya", "c:satoshi"], 6]);
    assert.equal((await ok<HomeTradersPage>(await tradersInfra("?search=@ben"), "home-traders-page", "public, s-maxage=10")).total, 0);
    assert.deepEqual(await readInfraProfitableTraders(web, 1_000), [A.jules, A.leo, A.maya, A.satoshi]);
    assert.deepEqual(metrics().map(({ outcome, reason, missing }) => ({ outcome, reason, missing })), [{ outcome: "infra", reason: undefined, missing: 0 }]);
    // A figure without a time takes the stored one; with none stored the page says no time, never 1970.
    await admin.query("UPDATE blast_infra_fixture.account_pnl_ranks SET as_of_ms = NULL WHERE entity = ANY($1::text[])", [[A.leo, A.late]]);
    await admin.query("DELETE FROM social_trader_pnl WHERE account_id = $1", [A.late]);
    const untimed = await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual(untimed.traders.filter((trader) => ["c:leo", "c:late"].includes(trader.key)).map((trader) => [trader.key, trader.pnl_as_of_ms]), [["c:leo", stored], ["c:late", undefined]]);
    // Listed rows with no figure on either side are no board: the stored or live read serves.
    await admin.query("DELETE FROM social_trader_pnl");
    await seedAccountPnlRank(admin, [{ ...row, entity: A.maya, realized_usd: null, complete: false }]);
    resetAccountPnlRankProbe();
    assert.equal(await boardInfraFallback(web, now), "empty");
  }));

test("Traders on blast-infra's ranking: nobody on the stored board is dropped; it serves while infra misses them", { skip }, (t) => {
  let elapsed = 0;
  return withFixture(async ({ admin, traders, tradersInfra, now }) => {
    const { metrics } = captureRankMetrics(t);
    await storeFixtureRanking(admin, now);
    await createAccountPnlRank(admin);
    const everyone = [A.maya, A.leo, A.jules, A.late, A.satoshi, A.cy, A.ben, A.solo];
    // Infra refreshes as the clock moves: each ranking is cut at the time it is seeded.
    const seed = (ids: readonly string[]) => seedAccountPnlRank(admin, ids.map((entity, index) => ({ entity, realized_usd: String(1_000 + index), as_of_ms: now + elapsed })));
    const read = async (route: typeof traders) => ok<HomeTradersPage>(await route("?limit=50"), "home-traders-page", "public, s-maxage=10");
    const last = () => { const { outcome, reason, missing } = metrics().at(-1)!; return [outcome, reason, missing]; };
    const onStored = async () => assert.deepEqual(withoutLag(await read(tradersInfra)), withoutLag(await read(traders)));
    // Seven of the eight missing, past the floor: the stored board at once, with everyone on it.
    await seed([A.maya]);
    await onStored();
    assert.equal((await read(tradersInfra)).global_total, 8);
    assert.deepEqual(last(), ["fallback", "partial", 7]);
    // A later probe runs behind the last answer: ask once to start it, and wait for its report.
    const probeAfter = async (ms: number) => {
      const before = metrics().length;
      elapsed += ms;
      await read(tradersInfra);
      while (metrics().length === before) await new Promise((resolve) => { setTimeout(resolve, 5); });
    };
    // One still missing: no flip back.
    await seed(everyone.slice(1));
    await probeAfter(ACCOUNT_PNL_RANK_PROBE_MS);
    await onStored();
    assert.deepEqual(last(), ["fallback", "partial", 1]);
    await seed(everyone);
    await probeAfter(ACCOUNT_PNL_RANK_PROBE_MS);
    assert.deepEqual([(await read(tradersInfra)).traders[0]!.key, last()], ["c:solo", ["infra", undefined, 0]]);
    // Another account newly missing at each probe: never the stored board, however long it goes on.
    for (const missing of [...everyone, ...everyone]) {
      await seed(everyone.filter((id) => id !== missing));
      await probeAfter(ACCOUNT_PNL_RANK_PROBE_MS);
      assert.deepEqual([(await read(tradersInfra)).global_total, last()], [7, ["infra", undefined, 1]]);
    }
    // One newly missing: tolerated for the two minutes a new account may take, then the stored board.
    await seed(everyone.slice(1));
    await probeAfter(ACCOUNT_PNL_RANK_PROBE_MS);
    assert.deepEqual([(await read(tradersInfra)).global_total, last()], [7, ["infra", undefined, 1]]);
    await probeAfter(ACCOUNT_PNL_RANK_PARTIAL_MS);
    await onStored();
    assert.deepEqual(last(), ["fallback", "partial", 1]);
  }, { elapsedMs: () => elapsed });
});

test("Traders on blast-infra's ranking: a read that fails for any reason serves the stored ranking, and so do the pro traders", { skip }, (t) =>
  withFixture(async ({ admin, traders, tradersInfra, web, now }) => {
    const { metrics } = captureRankMetrics(t);
    await storeFixtureRanking(admin, now);
    await createAccountPnlRank(admin);
    const seed = () => seedAccountPnlRank(admin, [A.maya, A.leo, A.jules, A.late, A.satoshi, A.cy, A.ben, A.solo].map((entity, index) => ({ entity, realized_usd: String(1_000 + index), as_of_ms: now })));
    await seed();
    const last = () => { const { outcome, reason, cause } = metrics().at(-1)!; return [outcome, reason, cause]; };
    assert.equal((await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10")).traders[0]!.key, "c:solo");
    // Under the cached probe the figure turns to text: an operator the board's SQL has no function for.
    await admin.query("DROP VIEW chain_read_v1.account_pnl_rank");
    await admin.query(`CREATE VIEW chain_read_v1.account_pnl_rank AS SELECT entity, entity_kind, listed, total_usd::text AS total_usd, complete, as_of_ms FROM blast_infra_fixture.account_pnl_ranks;
      GRANT SELECT ON chain_read_v1.account_pnl_rank TO blast_web`);
    const profitable = await readInfraProTraders(web, 1_000, now);
    assert.deepEqual([profitable, last()], [await readProfitableTraders(web, 1_000), ["fallback", "read_failed", "42883"]]);
    assert.ok(profitable.length > 0);
    assert.equal(await boardInfraFallback(web, now), "read_failed", "the board leaves with them");
    resetAccountPnlRankProbe();
    const stored = withoutLag(await ok<HomeTradersPage>(await traders("?limit=50"), "home-traders-page", "public, s-maxage=10"));
    assert.deepEqual(withoutLag(await ok<HomeTradersPage>(await tradersInfra("?limit=50"), "home-traders-page", "public, s-maxage=10")), stored, "the probe fails");
    assert.deepEqual(last(), ["fallback", "read_failed", "42883"]);

    // The same after a probe that passed: the page's own read fails.
    const broken = (code: string): ReadableDatabase => ({
      read: (sql, values, rowMode) => (sql.includes("AS ranked") && sql.includes("account_pnl_rank")
        ? Promise.reject(new Error("query failed", { cause: Object.assign(new Error("database"), { code }) })) : web.read(sql, values, rowMode)),
    });
    await dropAccountPnlRank(admin);
    await createAccountPnlRank(admin);
    await seed();
    for (const code of ["57014", "42804"]) {
      resetAccountPnlRankProbe();
      const answer = await readHomeTraders(web, "24h", { nowMs: now, hiddenKinds: [], terms: null, infraRank: true, portfolios: { db: broken(code), wallets: { wallets: async () => [] } } }, { search: "", page: 1, limit: 50 });
      assert.deepEqual([keysOf(answer.traders), last()], [keysOf(stored.traders), ["fallback", "read_failed", code]]);
    }

    // A later read of the page is not the ranking's: its error is the request's, as on the stored board, which stays unused.
    const names: ReadableDatabase = {
      read: (sql, values, rowMode) => (sql.includes("social_account_identities") && !sql.includes("account_pnl_rank") && !sql.includes("social_trader_pnl")
        ? Promise.reject(new Error("names failed")) : web.read(sql, values, rowMode)),
    };
    resetAccountPnlRankProbe();
    for (const infraRank of [false, true]) {
      await assert.rejects(readHomeTraders(web, "24h", { nowMs: now, hiddenKinds: [], terms: null, infraRank, portfolios: { db: names, wallets: { wallets: async () => [] } } }, { search: "", page: 1, limit: 50 }), /names failed/);
    }
    assert.equal(await boardInfraFallback(web, now), null, "the board stays on infra's ranking");
  }));

test("Traders on blast-infra's ranking: 5,000 listed accounts among 20,000 lone wallets serve pages and searches inside the latency budget", { skip }, () =>
  withFixture(async ({ admin, tradersInfra, web, now }) => {
    const count = 5_000;
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'did:privy:load' || n, 'load' || n, 'Load ' || n, 'x-load' || n, 'xload' || n,
        'public', now(), now(), true FROM generate_series(1, $1::int) n`, [count]);
    await admin.query(`INSERT INTO social_account_wallets (account_id, address, verified_at)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, '0x' || lpad(to_hex(900000 + n), 64, '0'), now() FROM generate_series(1, $1::int) n`, [count]);
    await createAccountPnlRank(admin);
    await admin.query(`INSERT INTO blast_infra_fixture.account_pnl_ranks
        (entity, entity_kind, listed, realized_usd, unrealized_usd, total_usd, realized_rank, total_rank, complete, wallets, as_of_ms)
      SELECT entity, kind, kind = 'account', figure, 0, figure, rank() OVER (ORDER BY figure DESC), rank() OVER (ORDER BY figure DESC), true, 1, $2::bigint
      FROM (
        SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0')) AS entity, 'account' AS kind, (n - $1::int / 2)::numeric AS figure FROM generate_series(1, $1::int) n
        UNION ALL SELECT '0x' || lpad(to_hex(2000000 + n), 64, '0'), 'wallet', (n % 7000 - 3500)::numeric FROM generate_series(1, 20000) n
      ) e`, [count, now]);
    // Everyone stored too, so the probe compares two full rankings.
    await admin.query(`INSERT INTO social_trader_pnl (account_id, state, pnl_usd, value_usd, holdings, holdings_total, wallets_digest, computed_ms, attempted_ms)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'ranked', n, '10.00', '[]', 0, '', $2::bigint, $2::bigint FROM generate_series(1, $1::int) n`, [count, now]);
    // Before the tables have statistics (as after a bulk load) the planner guesses a row or so: the probe must not turn quadratic.
    const probeTimes = async () => {
      const times: number[] = [];
      for (let run = 0; run < 3; run += 1) {
        resetAccountPnlRankProbe();
        const start = performance.now();
        assert.equal(await boardInfraFallback(web, now), null);
        times.push(performance.now() - start);
      }
      return times;
    };
    const unanalyzed = await probeTimes();
    await admin.query("ANALYZE");
    const analyzed = await probeTimes();
    const timings: number[] = [];
    const queries = ["?limit=50", "?limit=50&page=40", "?limit=50&page=100", "?search=Load%204242", "?search=%40load77"];
    let first: HomeTradersPage | undefined;
    for (let round = 0; round < 10; round += 1) {
      for (const query of queries) {
        const start = performance.now();
        const page = await ok<HomeTradersPage>(await tradersInfra(query), "home-traders-page", "public, s-maxage=10");
        timings.push(performance.now() - start);
        first ??= page;
      }
    }
    assert.equal(first!.global_total, count);
    assert.deepEqual([first!.traders[0]!.rank, first!.traders[0]!.key], [1, `c:load${count}`]);
    const sorted = [...timings].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)]!;
    const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
    console.log(`Traders leaderboard on blast-infra's ranking, ${count} listed accounts and 20,000 lone wallets, ${timings.length} reads: p50 ${p50.toFixed(1)}ms, p95 ${p95.toFixed(1)}ms; board probe before ANALYZE ${unanalyzed.map((ms) => ms.toFixed(1)).join("/")}ms, after ${analyzed.map((ms) => ms.toFixed(1)).join("/")}ms (route, local disposable PostgreSQL)`);
    assert.ok(Math.min(...unanalyzed) < 600, `probe before ANALYZE ${unanalyzed}ms`);
    assert.ok(p95 < 500, `p95 ${p95}ms`);
  }));

test("Account wallet links (0216): blast-infra reads one row per owned wallet with the board's listed rule, and a revision that moves on a link", { skip }, () =>
  withFixture(async ({ admin, now }) => {
    const client = await admin.connect();
    const asIndexer = async <Row extends Record<string, unknown>>(sql: string): Promise<Row[]> => {
      await client.query("SET ROLE blast_indexer");
      try { return (await client.query<Row>(sql)).rows; } finally { await client.query("RESET ROLE"); }
    };
    try {
      const maya = (await client.query<{ account_id: string }>("SELECT account_id::text FROM social_account_identities WHERE callsign = 'maya'")).rows[0]!.account_id;
      const links = await asIndexer<{ account_id: string; address: string; listed: boolean; linked_at_ms: string }>("SELECT account_id::text, address, listed, linked_at_ms::text FROM social_account_wallet_links");
      assert.equal(new Set(links.map((row) => row.address)).size, links.length, "one row per address");
      assert.ok(links.some((row) => row.account_id === maya && row.address === W.mayaA && row.listed && Number(row.linked_at_ms) > 0));
      // The view repeats 0171's ownership rule (it cannot read that security_invoker view for infra): the same rows.
      const owners = (await client.query<{ account_id: string; address: string }>("SELECT account_id::text, address FROM social_wallet_owners")).rows;
      const pairs = (rows: readonly { account_id: string; address: string }[]) => rows.map((row) => `${row.account_id} ${row.address}`).sort();
      assert.deepEqual(pairs(links), pairs(owners));
      const revision = async () => BigInt((await asIndexer<{ revision: string }>("SELECT revision::text FROM social_account_wallet_links_revision"))[0]!.revision);
      const before = await revision();
      const added = hex("ab01");
      await client.query("INSERT INTO social_account_wallets (account_id, address, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [maya, added, now]);
      assert.ok(await revision() > before, "a link moves the revision");
      assert.ok((await asIndexer<{ account_id: string }>(`SELECT account_id::text FROM social_account_wallet_links WHERE address = '${added}'`))[0]?.account_id === maya);
      const linked = await revision();
      await client.query("DELETE FROM social_account_wallets WHERE address = $1", [added]);
      assert.ok(await revision() > linked, "an unlink moves the revision");
      assert.equal((await asIndexer(`SELECT 1 FROM social_account_wallet_links WHERE address = '${added}'`)).length, 0, "an unlinked wallet has no owner");
      // A closed account (0171: private) keeps its wallets, unlisted, and the revision moves.
      const open = await revision();
      await client.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [maya]);
      assert.ok(await revision() > open);
      assert.deepEqual((await asIndexer<{ listed: boolean }>(`SELECT listed FROM social_account_wallet_links WHERE address = '${W.mayaA}'`)).map((row) => row.listed), [false]);
      // The view is all infra reads: the tables behind it stay closed to it.
      await assert.rejects(asIndexer("SELECT 1 FROM social_accounts LIMIT 1"), /permission denied/);
    } finally {
      client.release();
    }
  }));

test("Account wallet links (0224): as blast_indexer reads it, portfolio_shared is the wallet page's naming and never null, and the revision moves whenever it flips", { skip }, () =>
  withFixture(async ({ admin, web, now }) => {
    const client = await admin.connect();
    const rows = async () => {
      await client.query("SET ROLE blast_indexer");
      try {
        const read = (await client.query<{ address: string; portfolio_shared: boolean }>("SELECT address, portfolio_shared FROM social_account_wallet_links ORDER BY address")).rows;
        for (const row of read) assert.equal(typeof row.portfolio_shared, "boolean", `never null: ${row.address}`);
        return read;
      } finally { await client.query("RESET ROLE"); }
    };
    const shared = async (address: string) => (await rows()).find((row) => row.address === address)?.portfolio_shared;
    const revision = async () => BigInt((await client.query<{ revision: string }>("SELECT revision::text FROM social_account_wallet_links_revision")).rows[0]!.revision);
    const asPage = async (label: string) => {
      for (const row of await rows()) assert.equal(row.portfolio_shared, await readWalletCallsign(web, row.address) !== null, `${label}: ${row.address}`);
    };
    try {
      await client.query("UPDATE social_accounts SET portfolio_public = (privacy = 'public') WHERE deleted_at IS NULL");
      await asPage("every account sharing");
      const all = await rows();
      assert.ok(all.some((row) => row.portfolio_shared) && all.some((row) => !row.portfolio_shared), "the fixture has both kinds");
      // 0216's columns keep their places; the new one is last.
      const columns = (await client.query<{ name: string }>("SELECT attname AS name FROM pg_attribute WHERE attrelid = 'social_account_wallet_links'::regclass AND attnum > 0 ORDER BY attnum")).rows.map((row) => row.name);
      assert.deepEqual(columns, ["account_id", "address", "linked_at_ms", "listed", "portfolio_shared"]);

      /** Each change flips the wallet and moves the revision, and the wallet page agrees after it. */
      const flips = async (label: string, address: string, to: boolean | undefined, sql: string, values: unknown[] = []) => {
        const [before, was] = [await revision(), await shared(address)];
        await client.query(sql, values);
        assert.ok(await revision() > before, `${label}: the revision moves`);
        assert.notEqual(was, to, `${label}: was not so already`);
        assert.equal(await shared(address), to, label);
        await asPage(label);
      };
      const wallet = W.mayaA;
      const account = "UPDATE social_accounts SET";
      await flips("portfolio off", wallet, false, `${account} portfolio_public = false WHERE account_id = $1`, [A.maya]);
      await flips("portfolio on", wallet, true, `${account} portfolio_public = true WHERE account_id = $1`, [A.maya]);
      await flips("sharing not started", wallet, false, `${account} sharing_since = NULL WHERE account_id = $1`, [A.maya]);
      await flips("sharing started", wallet, true, `${account} sharing_since = to_timestamp($2 / 1000.0) WHERE account_id = $1`, [A.maya, now - HOUR]);
      await flips("sharing later", wallet, false, `${account} sharing_since = now() + interval '1 hour' WHERE account_id = $1`, [A.maya]);
      await flips("sharing again", wallet, true, `${account} sharing_since = to_timestamp($2 / 1000.0) WHERE account_id = $1`, [A.maya, now - HOUR]);
      await flips("private", wallet, false, `${account} privacy = 'private', sharing_since = NULL WHERE account_id = $1`, [A.maya]);
      await flips("public again", wallet, true, `${account} privacy = 'public', sharing_since = to_timestamp($2 / 1000.0) WHERE account_id = $1`, [A.maya, now - HOUR]);
      const added = hex("ab02");
      await flips("linked", added, true, "INSERT INTO social_account_wallets (account_id, address, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [A.maya, added, now - HOUR]);
      // Two accounts claiming one address own it neither way, so its row goes.
      const conflict = [(await client.query<{ privy_did: string }>("SELECT privy_did FROM social_accounts WHERE account_id = $1", [A.leo])).rows[0]!.privy_did, added];
      await flips("a second owner", added, undefined, "INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ($1, $2)", conflict);
      await flips("one owner again", added, true, "DELETE FROM presale_embedded_wallets WHERE privy_did = $1 AND address = $2", conflict);
      await flips("unlinked", added, undefined, "DELETE FROM social_account_wallets WHERE address = $1", [added]);
      await flips("deleted", wallet, undefined, `${account} deleted_at = now(), privacy = 'private', sharing_since = NULL, portfolio_public = false, sui_address = NULL WHERE account_id = $1`, [A.maya]);
    } finally {
      client.release();
    }
  }));

test("The thread: participants grouped, mixed directions visible, the events beneath, keyset pages without repeats", { skip }, () =>
  withFixture(async ({ admin, thread }) => {
    const orbit = await ok<HomeThreadPage>(await thread(`?presale=${P.orbit}`), "home-thread-page");
    assert.deepEqual(keysOf(orbit.participants), ["c:maya", "c:leo", "c:jules", `w:${W.priv}`, `w:${W.late}`, `w:${W.anon}`]);
    const maya = orbit.participants[0]!;
    assert.deepEqual([maya.buys?.count, maya.sells?.count, maya.events_total, maya.events?.length, maya.events_more], [3, 1, 4, 4, false]);
    assert.deepEqual(maya.events!.map((event) => event.kind), ["trade_sell", "trade_buy", "trade_buy", "trade_buy"]);
    assert.equal(maya.events![0]!.quote?.atoms, "25000000");
    assert.equal(maya.events![3]!.has_why, true);
    assert.equal(maya.events![0]!.has_why, false);
    // Ben follows Maya; nobody follows the anonymous wallets (unknown, not 0).
    assert.equal(maya.followers, 1);
    assert.equal(orbit.participants[5]!.followers, null);
    // Seven follow Jules, but priv is private: Home counts public followers only, as the profile does.
    const jules = orbit.participants[2]!;
    assert.equal(jules.followers, 6);
    const anon = orbit.participants[5]!;
    assert.deepEqual([anon.events_total, anon.events!.map((event) => event.activity_id.split(":")[3])], [2, ["1", "0"]]);
    assert.deepEqual([orbit.totals.participants, orbit.totals.events, orbit.totals.sellers], [6, 10, 2]);
    assert.equal(orbit.next_cursor, null);
    const crowd = await ok<HomeThreadPage>(await thread(`?presale=${P.crowd}`), "home-thread-page");
    assert.equal(crowd.participants.length, HOME_THREAD_PAGE);
    assert.ok(crowd.next_cursor);
    const rest = await ok<HomeThreadPage>(await thread(`?presale=${P.crowd}&cursor=${encodeURIComponent(crowd.next_cursor!)}`), "home-thread-page");
    assert.equal(rest.participants.length, 3);
    assert.equal(rest.next_cursor, null);
    assert.equal(new Set([...keysOf(crowd.participants), ...keysOf(rest.participants)]).size, 23);
    assert.equal(rest.totals.participants, 23);
    const empty = await ok<HomeThreadPage>(await thread(`?presale=${P.quiet}`), "home-thread-page");
    assert.deepEqual([empty.participants, empty.totals.participants], [[], 0]);
    const pinned = `?presale=${P.orbit}&at=${checkpoint}`;
    const behind = await thread(pinned);
    assert.equal(behind.status, 503);
    assert.equal(behind.headers.get("cache-control"), "no-store");
    await admin.query(advanceWatermark(checkpoint, 0, "market"));
    const caughtUp = await ok<HomeThreadPage>(await thread(pinned), "home-thread-page");
    assert.equal(caughtUp.totals.events, orbit.totals.events + 1);
    for (const bad of ["", "?presale=x", `?presale=${P.orbit}&cursor=zzz`, `${pinned}&at=0`, `?presale=${P.orbit}&at=-1`]) assert.equal((await thread(bad)).status, 400, bad);
  }));

test("The thread under a trade floor: a dust burst cannot hide the window's real trades; unproven trades stay; the totals stay whole", { skip }, () =>
  withFixture(async ({ admin, now, thread }) => {
    // 25 wallets trade a cent each, newer than every CROWD buy; checkpoints under the watermark, so all are committed.
    const at = (n: number, ms: number, row: Partial<ChainActivityRow>) => activity("trade_buy", hex(`d0${n.toString(16).padStart(2, "0")}`), CROWD, ms, { checkpoint: 49_000 + n, ...row });
    const dust = Array.from({ length: 25 }, (_, n) => at(n, now - 50_000 + n * 1_000, { quote_amount: "10000", usd_value: "0.01" }));
    const unpriced = at(30, now - 55_000, { quote_type: SUI, quote_amount: "1000", usd_value: null });
    const atPar = at(31, now - 56_000, { quote_amount: "1000000", usd_value: "0.99" });
    const suiDust = at(32, now - 57_000, { quote_type: SUI, quote_amount: "100000000", usd_value: "0.35" });
    const usdcDust = at(33, now - 58_000, { quote_amount: "990000", usd_value: null });
    await seedChainRead(admin, { activity: [...dust, unpriced, atPar, suiDust, usdcDust] });
    const all = await ok<HomeThreadPage>(await thread(`?presale=${P.crowd}`), "home-thread-page");
    assert.deepEqual(keysOf(all.participants), dust.slice(5).reverse().map((row) => `w:${row.actor}`));
    const floored = await ok<HomeThreadPage>(await thread(`?presale=${P.crowd}&min_trade_usd=1`), "home-thread-page");
    assert.deepEqual(keysOf(floored.participants).slice(0, 3), [`w:${unpriced.actor}`, `w:${atPar.actor}`, `w:${hex("cc16")}`]);
    assert.equal(floored.participants.length, HOME_THREAD_PAGE);
    assert.ok(!keysOf(floored.participants).some((key) => key === `w:${suiDust.actor}` || key === `w:${usdcDust.actor}`));
    assert.deepEqual(floored.totals, all.totals);
    for (const bad of ["0", "2", "1.5", "01", "1&min_trade_usd=1"]) assert.equal((await thread(`?presale=${P.crowd}&min_trade_usd=${bad}`)).status, 400, bad);
  }));

test("Tiny trades (under a cent): no list shows them and no count counts them, the switch on or off; the volume sums them", { skip }, () =>
  withFixture(async ({ admin, now, thread }) => {
    const before = await ok<HomeThreadPage>(await thread(`?presale=${P.orbit}`), "home-thread-page");
    const at = (n: number, kind: string, actor: string, row: Partial<ChainActivityRow>) => activity(kind, actor, ORBIT, now - 40_000 - n * 1_000, { checkpoint: 49_100 + n, ...row });
    // USDC proven tiny by its atoms ($0.009999, no USD), SUI by its USD, and Maya's tiny sell beside her real one.
    const usdcTiny = at(0, "trade_buy", hex("7e00"), { quote_amount: "9999", usd_value: null });
    const suiTiny = at(1, "trade_sell", hex("7e01"), { quote_type: SUI, quote_amount: "1000", usd_value: "0.004" });
    const mayaTiny = at(2, "trade_sell", W.mayaA, { quote_amount: "5000", usd_value: "0.005" });
    // A cent is not tiny.
    const cent = at(3, "trade_buy", hex("7e03"), { quote_amount: "10000", usd_value: "0.01" });
    await seedChainRead(admin, { activity: [usdcTiny, suiTiny, mayaTiny, cent] });
    for (const query of ["", "&min_trade_usd=1"]) {
      const after = await ok<HomeThreadPage>(await thread(`?presale=${P.orbit}${query}`), "home-thread-page");
      const keys = keysOf(after.participants);
      assert.ok(!keys.includes(`w:${usdcTiny.actor}`) && !keys.includes(`w:${suiTiny.actor}`), query);
      assert.equal(keys.includes(`w:${cent.actor}`), query === "", query);
      const maya = after.participants.find((row) => row.key === "c:maya")!;
      assert.deepEqual([maya.sells?.count, maya.events_total, maya.events!.length], [1, 4, 4], query);
      const { totals } = after;
      assert.deepEqual([totals.participants, totals.events, totals.buyers, totals.sellers],
        [before.totals.participants + 1, before.totals.events + 1, before.totals.buyers + 1, before.totals.sellers], query);
      const atoms = (amounts: typeof totals.sold, type: string) => BigInt(amounts.find((amount) => amount.quote_type === type)?.atoms ?? "0");
      assert.equal(atoms(totals.sold, QUOTE) - atoms(before.totals.sold, QUOTE), 5_000n, "the tiny sell is volume");
      assert.equal(atoms(totals.sold, SUI) - atoms(before.totals.sold, SUI), 1_000n);
      assert.equal(atoms(totals.bought, QUOTE) - atoms(before.totals.bought, QUOTE), 19_999n);
    }
  }));

test("The discussion: the sale's posts with a why, newest first, as feed items; empty is empty; a hidden sale has no page", { skip }, () =>
  withFixture(async ({ discussion, ids }) => {
    // T-043: a sale the web does not show has no discussion to read, whatever its posts were stamped with.
    assert.equal((await discussion(`?presale=${P.excluded}`)).status, 404);
    const orbit = await ok<HomeDiscussionPage>(await discussion(`?presale=${P.orbit}`), "home-discussion-page");
    assert.deepEqual(orbit.items.map((item) => item.entry_id), [ids.leoSell, ids.mayaBuy1]);
    assert.deepEqual(orbit.items.map((item) => item.why?.text), ["Taking profit here.", "In for the pool depth."]);
    assert.equal(orbit.items[0]!.actor?.type === "account" && orbit.items[0]!.actor.callsign, "leo");
    assert.equal(orbit.total, 2);
    const one = await ok<HomeDiscussionPage>(await discussion(`?presale=${P.orbit}&limit=1`), "home-discussion-page");
    assert.equal(one.items.length, 1);
    assert.ok(one.next_cursor);
    const next = await ok<HomeDiscussionPage>(await discussion(`?presale=${P.orbit}&limit=1&cursor=${encodeURIComponent(one.next_cursor!)}`), "home-discussion-page");
    assert.deepEqual(next.items.map((item) => item.entry_id), [ids.mayaBuy1]);
    const eman = await ok<HomeDiscussionPage>(await discussion(`?presale=${P.eman}`), "home-discussion-page");
    assert.deepEqual([eman.items, eman.total], [[], 0]);
    assert.equal((await discussion("?presale=x")).status, 400);
  }));

test("Following: strictly the viewer's follows, previews and threads scoped, discussion-only labelled, private and visitor states", { skip }, () =>
  withFixture(async ({ admin, following }) => {
    const ben = await ok<HomeFollowingResponse>(await following("ben", { mode: "coins", window: "24h" }), "home-following-response", "private, no-store");
    assert.equal(ben.mode, "coins");
    assert.equal(ben.mode, "coins");
    assert.equal(ben.following, 4);
    // By the latest followed activity or post: Maya's sell 2 min ago, Cyra's post 10 min ago, Maya's commit 30 min ago.
    assert.deepEqual(symbols(ben.coins), ["ORBIT", "QUIET", "HALO"]);
    const orbit = ben.coins[0]!;
    // Ben follows Maya, Leo and Jules (everyone does): three participants, their six events; the wallets and Satoshi never appear.
    assert.deepEqual([orbit.qualified, orbit.activity.scope, orbit.activity.participants, orbit.activity.buyers, orbit.activity.sellers, orbit.activity.events], ["activity", "followed", 3, 2, 2, 6]);
    assert.deepEqual(keysOf(orbit.activity.preview), ["c:maya", "c:leo", "c:jules"]);
    assert.ok(orbit.activity.preview.every((row) => row.relation === "followed"));
    // The biggest holders are the coin's public fact (the same for every reader) and may name any wallet; the followed activity never does.
    assert.doesNotMatch(JSON.stringify(ben, (key, value: unknown) => (key === "top_holders" ? undefined : value)), /satoshi|bb01|aa05|aa06/);
    const halo = ben.coins[2]!;
    assert.deepEqual([halo.lifecycle, halo.activity.backers, halo.activity.participants], ["open", 1, 1]);
    const quiet = ben.coins[1]!;
    assert.deepEqual([quiet.qualified, quiet.activity.events, quiet.discussion.posts], ["discussion", 0, 1]);
    const preview = await ok<HomeFollowingResponse>(await following("ben", { mode: "preview", window: "24h", presale_ids: [P.orbit, P.eman] }), "home-following-response", "private, no-store");
    assert.equal(preview.mode, "preview");
    assert.deepEqual([preview.previews[P.orbit]!.participants, preview.previews[P.eman]!.participants, preview.previews[P.eman]!.preview], [3, 0, []]);
    const thread = await ok<HomeFollowingResponse>(await following("ben", { mode: "thread", window: "24h", presale_id: P.orbit }), "home-following-response", "private, no-store");
    assert.equal(thread.mode, "thread");
    assert.deepEqual(keysOf(thread.participants), ["c:maya", "c:leo", "c:jules"]);
    assert.deepEqual([thread.totals.scope, thread.totals.participants, thread.participants[0]!.relation, thread.participants[0]!.events?.length], ["followed", 3, "followed", 4]);
    // The tape: the followed accounts' events across every coin, newest first; wallets and the unfollowed never appear.
    const tape = await ok<HomeFollowingResponse>(await following("ben", { mode: "tape", window: "24h" }), "home-following-response", "private, no-store");
    assert.equal(tape.mode, "tape");
    assert.ok(tape.events.length >= 6 && tape.events.length <= 12, `${tape.events.length} tape events`);
    assert.ok(tape.events.every((event, index) => index === 0 || tape.events[index - 1]!.occurred_at_ms >= event.occurred_at_ms), "newest first");
    assert.deepEqual([tape.events[0]!.actor.type === "account" ? tape.events[0]!.actor.callsign : null, tape.events[0]!.kind, tape.events[0]!.coin.symbol], ["maya", "trade_sell", "ORBIT"]);
    assert.ok(tape.events.every((event) => event.actor.type === "account" && ["maya", "leo", "jules", "cyra"].includes(event.actor.callsign)));
    assert.doesNotMatch(JSON.stringify(tape), /satoshi|bb01|aa05|aa06/);
    // Each tape event carries the coin's cap right after it, when the indexer stamped one.
    assert.ok(tape.events.every((event) => event.market_cap_usd === null), "no cap stamped yet");
    await admin.query("UPDATE blast_infra_fixture.activity SET market_cap_usd = 45000.5 WHERE actor = ANY($1::text[]) AND kind = 'trade_sell'", [[W.mayaA, W.mayaB]]);
    const capped = await ok<HomeFollowingResponse>(await following("ben", { mode: "tape", window: "24h" }), "home-following-response", "private, no-store");
    assert.equal(capped.mode, "tape");
    assert.deepEqual([capped.events[0]!.kind, capped.events[0]!.market_cap_usd], ["trade_sell", "45000.50"]);
    assert.ok(capped.events.filter((event) => event.kind !== "trade_sell").every((event) => event.market_cap_usd === null));
    const solo = await ok<HomeFollowingResponse>(await following("solo", { mode: "coins", window: "24h" }), "home-following-response", "private, no-store");
    assert.equal(solo.mode, "coins");
    assert.deepEqual([solo.following, solo.coins], [0, []]);
    assert.equal((await following(null, { mode: "coins", window: "24h" })).status, 401);
    for (const bad of [{ mode: "coins" }, { mode: "coins", window: "24h", limit: 0 }, { mode: "preview", window: "1h", presale_ids: [] }, { mode: "thread", window: "1h" }, { mode: "tape", window: "1h", limit: 5 }, { mode: "x", window: "1h" }]) {
      assert.equal((await following("ben", bad)).status, 400, JSON.stringify(bad));
    }
  }));


test("Following covers every Blast coin: a followed account's launch vault coin and live curve trades reach the tape, the coins and the preview; an unfollowed account's never do", { skip }, () =>
  withFixture(async ({ admin, following, now }) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6)", [QUOTE]);
    const metadata = (coinType: string, symbol: string) =>
      admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,$2,$2,9)", [coinType, symbol]);
    // VAULT: launched straight into a Cetus launch vault, no presale.
    const vault = coinOf(hex("fa1"), "VAULT");
    await metadata(vault, "VAULT");
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0)`, [hex("fa10"), vault, `${hex("f")}::cetus::Venue`, QUOTE]);
    // CURVE and OTHER: bonding curves still filling, no vault yet.
    const liveCurve = async (id: string, symbol: string) => {
      const coinType = coinOf(hex(id), symbol);
      const poolKey = `blast_curve:${hex(`${id}0`)}`;
      await metadata(coinType, symbol);
      await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
        VALUES ($1,9,$2,$2,'{}',$3,41000,$4,1000000000000000000,0)`, [coinType, W.anon, poolKey, now - 2 * DAY]);
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,'2000000000',$5)`, [poolKey, coinType, QUOTE, now - 2 * DAY, { graduation_target: "8000000000" }]);
      return coinType;
    };
    const curve = await liveCurve("fc1", "CURVE");
    const other = await liveCurve("fc2", "OTHER");
    const trade = (kind: string, actor: string, coinType: string, agoMs: number, cp: number, venue: string) =>
      activity(kind, actor, null, now - agoMs, { checkpoint: cp, coin_type: coinType, coin_amount: "1000000000", quote_amount: "50000000", usd_value: "50", venue });
    await seedChainRead(admin, {
      activity: [
        // Maya (followed by ben) buys VAULT and sells CURVE.
        trade("trade_buy", W.mayaA, vault, 30_000, 49_980, "cetus"),
        trade("trade_sell", W.mayaB, curve, 40_000, 49_981, "blast_curve"),
        // Satoshi (named, not followed by ben) and an unnamed wallet: never in ben's reads.
        trade("trade_buy", W.satoshi, other, 20_000, 49_982, "blast_curve"),
        trade("trade_buy", W.anon, vault, 10_000, 49_983, "cetus"),
      ],
    });

    const tape = await ok<HomeFollowingResponse>(await following("ben", { mode: "tape", window: "24h" }), "home-following-response", "private, no-store");
    assert.equal(tape.mode, "tape");
    const standalone = tape.events.filter((event) => event.coin.presale_id === null);
    assert.deepEqual(standalone.map((event) => [event.actor.type === "account" ? event.actor.callsign : null, event.kind, event.coin.symbol, event.coin.coin_type]),
      [["maya", "trade_buy", "VAULT", vault], ["maya", "trade_sell", "CURVE", curve]]);
    assert.equal(tape.events[0]!.coin.coin_type, vault, "newest first, across presale and standalone coins");
    assert.doesNotMatch(JSON.stringify(tape), /satoshi|OTHER|bb01/);

    const ben = await ok<HomeFollowingResponse>(await following("ben", { mode: "coins", window: "24h" }), "home-following-response", "private, no-store");
    assert.equal(ben.mode, "coins");
    assert.deepEqual(symbols(ben.coins), ["VAULT", "CURVE", "ORBIT", "QUIET", "HALO"]);
    const [vaultCoin, curveCoin] = ben.coins;
    assert.deepEqual([vaultCoin!.presale_id, vaultCoin!.coin_type, vaultCoin!.activity.scope, vaultCoin!.activity.participants, vaultCoin!.activity.buyers], [null, vault, "followed", 1, 1]);
    assert.deepEqual(keysOf(vaultCoin!.activity.preview), ["c:maya"]);
    assert.deepEqual([curveCoin!.presale_id, curveCoin!.coin_type, curveCoin!.activity.participants, curveCoin!.activity.sellers], [null, curve, 1, 1]);

    const preview = await ok<HomeFollowingResponse>(await following("ben", { mode: "preview", window: "24h", presale_ids: [vault, curve, other, P.orbit] }), "home-following-response", "private, no-store");
    assert.equal(preview.mode, "preview");
    assert.deepEqual([vault, curve, other, P.orbit].map((id) => preview.previews[id]!.participants), [1, 1, 0, 3]);
    assert.deepEqual(keysOf(preview.previews[vault]!.preview), ["c:maya"]);
    assert.ok(preview.previews[vault]!.preview.every((row) => row.relation === "followed"));
  }));

test("Discover and saved coins fill missing price and supply from tracked pools independently", { skip }, () => {
  const oldie = indexedPoolCoin(listedType("OLDIE"))!;
  const visor = indexedPoolCoin(listedType("Visor"))!;
  const cent = coreCoin(listedType("CENT"))!;
  const leaf = coreCoin(listedType("LEAF"))!;
  const solo = indexedPoolCoin(listedType("SOLO"))!;
  let snapshots = 0;
  let poolPricesAvailable = true;
  return withFixture(async ({ admin, coins, discover, market, now }) => {
    // The window read every sort shares fills catalog FDV from one snapshot read, and the page reuses it.
    await ok<HomeCoinsPage>(await discover("?page=1&limit=5&sort=newest"), "home-coins-page");
    assert.equal(snapshots, 1);
    await ok<HomeCoinsPage>(await discover("?page=1&limit=5"), "home-coins-page");
    assert.equal(snapshots, 2);
    const page = await ok<HomeCoinsPage>(await discover("?page=2&limit=5&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1"), "home-coins-page");
    // SOLO's snapshot FDV ($12.50) lifts it to page 1, above the idle coins with no value.
    const idle = TRACKED.filter((coin) => coin.coinType !== solo.coinType);
    const total = FIXTURE_SYMBOLS.length + TRACKED.length;
    assert.deepEqual([page.page, page.pages, page.total, symbols(page.coins)], [2, Math.ceil(total / 5), total, ["QUIET", ...idle.slice(0, 4).map((coin) => coin.symbol)]]);
    // Each tracked row names its pool's venue, its decimals and its badge.
    const identity = (coin: (typeof TRACKED)[number]) => [coin.coinType, coin.poolKey.split(":")[0], coin.decimals, "verifiedTeam" in coin ? coin.verifiedTeam : undefined];
    assert.deepEqual(page.coins.slice(1).map((coin) => [coin.coin_type, coin.venue, coin.decimals, coin.verified_team]), idle.slice(0, 4).map(identity));
    const first = await ok<HomeCoinsPage>(await discover("?page=1&limit=5&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1"), "home-coins-page");
    const soloRow = first.coins.find((coin) => coin.coin_type === solo.coinType);
    assert.deepEqual([soloRow?.coin_type, soloRow?.venue, soloRow?.decimals, soloRow?.verified_team], [solo.coinType, "cetus", 6, undefined]);
    assert.equal(snapshots, 4);
    const every = await ok<HomeCoinsPage>(await discover("?limit=50&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1"), "home-coins-page");
    assert.deepEqual(every.coins.filter((coin) => TRACKED_SYMBOLS.includes(coin.symbol)).map((coin) => [coin.coin_type, coin.venue, coin.decimals, coin.verified_team]),
      [solo, ...idle].map(identity));
    const visorRow = every.coins.find((coin) => coin.coin_type === visor.coinType);
    const oldieRow = every.coins.find((coin) => coin.coin_type === oldie.coinType);
    assert.ok(visorRow && soloRow && oldieRow);
    assert.deepEqual([visorRow.price_usd, visorRow.fdv_usd, visorRow.mobile_market?.market_cap_usd], ["0.01", null, null]);
    assert.deepEqual([soloRow.price_usd, soloRow.price_as_of_ms, soloRow.fdv_usd], ["0.000625", now - MINUTE, "12.50"]);
    assert.deepEqual(soloRow.mobile_market, { market_cap_usd: "9.38", change_1h_bps: null });
    assert.deepEqual([soloRow.live_inputs?.total_supply, soloRow.live_inputs?.circulating_supply], ["20000000000", "15000000000"]);
    assert.equal(soloRow.change_24h_bps, null);
    assert.equal(soloRow.live_inputs?.price_checkpoint, undefined);
    assert.deepEqual([oldieRow.presale_id, oldieRow.sale, oldieRow.launch_id, oldieRow.launched_ms], [null, null, null, null]);
    assert.deepEqual([oldieRow.price_usd, oldieRow.holders, oldieRow.fdv_usd, oldieRow.spark], [null, null, null, []]);
    assert.equal(oldieRow.dex_volume, undefined);
    assert.equal(oldieRow.rank.why, "No indexed activity in the last 24h");
    const saved = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(solo.coinType)}`), "home-coins-page");
    assert.deepEqual([symbols(saved.coins), saved.missing, saved.pool_volumes?.[solo.coinType]], [["SOLO"], [], null]);
    assert.deepEqual([saved.coins[0]?.price_usd, saved.coins[0]?.fdv_usd], ["0.000625", "12.50"]);
    assert.equal((await market(`?coin=${encodeURIComponent(solo.coinType)}`)).status, 404);

    const shownPresaleId = hex("c001");
    await seedChainRead(admin, {
      presales: [
        presale(shownPresaleId, "Visor", "migrated", { sale_token: visor.coinType, venue: "cetus" }),
        presale(hex("c002"), "LEAF", "migrated", {
          sale_token: leaf.coinType, quote_type: CREATE_TEST_SUI_QUOTE_TYPE, quote_symbol: "TEST_SUI", quote_decimals: 9,
        }),
        presale(hex("c004"), "CENT", "migrated", {
          sale_token: cent.coinType, sale_symbol: null, sale_name: null, sale_icon_url: null, sale_decimals: null,
        }),
      ],
      prices: [{ coin_type: solo.coinType, usd_price: "0.002", as_of_ms: now, source: "pool" }],
    });
    await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
      VALUES ($1,'Oldie','OLDIE',9), ($2,'Usd Coin','USDC',6)`, [oldie.coinType, QUOTE]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'bluefin',$1,$4,40000,0)`,
    [hex("c003"), oldie.coinType, `${hex("f")}::bluefin::Venue`, QUOTE]);
    const overlaps = await ok<HomeCoinsPage>(await discover("?mobile_market=1&limit=50"), "home-coins-page");
    // LEAF's and CENT's presales take their pools off the list; Visor and OLDIE each keep one row.
    assert.equal(overlaps.total, FIXTURE_SYMBOLS.length + TRACKED.length - 2);
    assert.deepEqual(overlaps.coins.filter((coin) => coin.coin_type === oldie.coinType)
      .map((coin) => [coin.venue, coin.quote.symbol, coin.verified_team]), [["bluefin", "USDC", true]]);
    assert.deepEqual(overlaps.coins.filter((coin) => coin.coin_type === visor.coinType).map((coin) => [coin.presale_id, coin.price_usd]), [[shownPresaleId, null]]);
    assert.ok(!overlaps.coins.some((coin) => coin.coin_type === leaf.coinType || coin.coin_type === cent.coinType));
    // Known deployer only keeps exactly the coins the badge marks, Blast v1 coins included, in the same order.
    const everyCoin = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    const known = await ok<HomeCoinsPage>(await discover("?known_deployer=1&limit=50"), "home-coins-page");
    assert.deepEqual(symbols(known.coins), symbols(everyCoin.coins.filter((coin) => coin.verified_team === true)));
    assert.equal(known.total, known.coins.length);
    assert.ok(known.coins.some((coin) => coin.coin_type === oldie.coinType));
    assert.ok(!known.coins.some((coin) => coin.coin_type === solo.coinType));
    const indexedSolo = overlaps.coins.find((coin) => coin.coin_type === solo.coinType);
    assert.deepEqual([indexedSolo?.price_usd, indexedSolo?.price_as_of_ms, indexedSolo?.fdv_usd, indexedSolo?.mobile_market?.market_cap_usd], ["0.002", now, "40.00", "30.00"]);
    poolPricesAvailable = false;
    const soloQuery = `?presale=${encodeURIComponent(solo.coinType)}&mobile_market=1`;
    const supplyOnly = await ok<HomeCoinsByIds>(await coins(soloQuery), "home-coins-page");
    assert.deepEqual([supplyOnly.coins[0]?.price_usd, supplyOnly.coins[0]?.fdv_usd, supplyOnly.coins[0]?.mobile_market?.market_cap_usd], ["0.002", "40.00", "30.00"]);

    await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      VALUES ($1,6,$2,40000,$3,30000000000,5000000000)`, [solo.coinType, W.anon, now]);
    const readsBeforeIndexedSupply = snapshots;
    const indexedSupply = await ok<HomeCoinsByIds>(await coins(soloQuery), "home-coins-page");
    assert.deepEqual([indexedSupply.coins[0]?.fdv_usd, indexedSupply.coins[0]?.mobile_market?.market_cap_usd], ["60.00", "50.00"]);
    assert.equal(snapshots, readsBeforeIndexedSupply);
  }, {
    trackedPoolMarket: async (now) => {
      snapshots += 1;
      const asOfMs = now - MINUTE;
      return {
        [solo.coinType]: {
          ...(poolPricesAvailable && { price: { priceUsd: "0.000625", asOfMs } }),
          totalSupplyAtoms: "20000000000",
          circulatingSupplyAtoms: "15000000000",
        },
        [visor.coinType]: { price: { priceUsd: "0.01", asOfMs } },
      };
    },
  });
});

test("A saved coin with a kept price and no market here has its price, day change and line, and nothing a market would add", { skip }, () => {
  let marketReads = 0;
  let launchReads = 0;
  return withFixture(async ({ admin, coins, discover, now }) => {
    // The day's line keeps the prices on the half hour.
    const halfHour = 30 * MINUTE;
    const points = ([[DAY, "2.8"], [2 * HOUR, "3"], [HOUR, "3.2"]] as const).map(([ago, usd]) => [Math.floor((now - ago) / halfHour) * halfHour, usd] as const);
    await seedChainRead(admin, {
      price_history: points.map(([at, usd]) => ({ coin_type: SUI, resolution: "5m" as const, bucket_ms: at, usd_price: usd, as_of_ms: at, source: "pyth" as const })),
      coin_balances: [{ coin_type: SUI, owner: W.jules, balance: "5", updated_checkpoint: 45_000 }],
      coin_holder_history: [{ coin_type: SUI, checkpoint: 45_000, timestamp_ms: now - HOUR, holders: 7 }],
    });
    await admin.query("INSERT INTO coins (coin_type, decimals, launcher, created_checkpoint, created_at_ms, currency_supply) VALUES ($1, 9, '0x2', 1, 1, 10000000000000000000)", [SUI]);
    const query = `?presale=${encodeURIComponent(SUI)}&presale=${P.orbit}&window=24h&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1&dex_swaps=1&trader_stats=1&live_metrics=1&curve=1`;
    const page = await ok<HomeCoinsByIds>(await coins(query), "home-coins-page");
    assert.deepEqual([symbols(page.coins), page.missing], [["SUI", "ORBIT"], []]);
    const sui = page.coins[0]!;
    assert.deepEqual([sui.name, sui.decimals, sui.price_usd, sui.price_as_of_ms, sui.change_24h_bps, sui.mobile_market?.change_1h_bps], ["Sui", 9, "3.5", now, 2500, 938]);
    assert.deepEqual(sui.spark.map(([, usd]) => usd), ["2.8", "3", "3.2", "3.5"]);
    assert.deepEqual([sui.tradable, sui.launched_ms, sui.curve, sui.fdv_usd, sui.mobile_market?.market_cap_usd, sui.holders], [false, null, null, null, null, null]);
    assert.deepEqual([sui.dex_volume, sui.dex_swaps, page.pool_volumes?.[SUI], sui.activity.events], [undefined, undefined, null, 0]);
    assert.deepEqual([sui.top_holders.holders, sui.trader_stats, page.coins[1]!.trader_stats !== undefined], [[], undefined, true]);
    // My coins reads each coin through its own cache entry.
    const cached = await ok<HomeCoinsByIds>(await coins(`${query}&by_coin=1`), "home-coins-page");
    assert.deepEqual([cached.coins[0], cached.missing], [sui, []]);
    // Its package's publish is no launch, and no tracked pool prices it.
    assert.deepEqual([marketReads, launchReads], [0, 0]);
    // With no balance on record, its stats would read as known zeros.
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type = $1", [SUI]);
    const unheld = await ok<HomeCoinsByIds>(await coins(query.replace("window=24h", "window=1h")), "home-coins-page");
    assert.deepEqual([unheld.coins[0]!.trader_stats, unheld.coins[1]!.trader_stats !== undefined], [undefined, true]);
    // By itself, and never in a list.
    assert.deepEqual(symbols((await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(SUI)}`), "home-coins-page")).coins), ["SUI"]);
    // The kept price decides, not the coin: another curated coin with no pool joins with its first price.
    const [gold, silver] = [listedType("HARBOR"), listedType("suiTETHER")];
    const metals = `?presale=${encodeURIComponent(gold)}&presale=${encodeURIComponent(silver)}`;
    assert.deepEqual((await ok<HomeCoinsByIds>(await coins(metals), "home-coins-page")).missing, [gold, silver]);
    await seedChainRead(admin, { prices: [{ coin_type: gold, usd_price: "4100", as_of_ms: now, source: "pyth" }] });
    const priced = await ok<HomeCoinsByIds>(await coins(`${metals}&window=1h`), "home-coins-page");
    assert.deepEqual([priced.coins.map((coin) => [coin.symbol, coin.price_usd, coin.venue, coin.tradable]), priced.missing], [[["HARBOR", "4100", "", false]], [silver]]);
    // Beside a tracked pool coin, whose read brings every pool's figures, it still takes none.
    const beside = await ok<HomeCoinsByIds>(await coins(`${metals}&presale=${encodeURIComponent(trackedPoolCoins()[0]!.coinType)}&mobile_market=1`), "home-coins-page");
    assert.equal(marketReads, 1);
    assert.deepEqual([beside.coins[0]!.price_usd, beside.coins[0]!.fdv_usd, beside.coins[0]!.mobile_market?.market_cap_usd], ["4100", null, null]);
    // Once anything here lists the coin itself, that market answers for it, never a second row beside it.
    await seedChainRead(admin, { prices: [{ coin_type: silver, usd_price: "50", as_of_ms: now, source: "pyth" }] });
    const rowsOf = async (coin: string) => (await admin.query(priceOnlyCoinSource([coin])!)).rowCount;
    const listings = [
      [`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms) VALUES ($1,'blast_curve',$2,$3,'live',40000,1)`, [`blast_curve:${hex("ab01")}`, silver, SUI], "pools", "coin_type"],
      [`INSERT INTO blast_infra_fixture.vaults (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot) VALUES ($1,'launch',$1,$2,'0xf::bluefin::Venue','bluefin',$1,$3,40000,0)`, [hex("ab02"), silver, SUI], "blast_infra_fixture.vaults", "meme_type"],
    ] as const;
    for (const [insert, values, table, column] of listings) {
      assert.equal(await rowsOf(silver), 1);
      await admin.query(insert, [...values]);
      assert.equal(await rowsOf(silver), 0, table);
      await admin.query(`DELETE FROM ${table} WHERE ${column} = $1`, [silver]);
    }
    await admin.query("UPDATE blast_infra_fixture.presales SET sale_token = $1 WHERE presale_id = $2", [silver, P.eman]);
    assert.equal(await rowsOf(silver), 0, "presales");
    assert.ok(!symbols((await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page")).coins).includes("SUI"));
  }, {
    trackedPoolMarket: async () => {
      marketReads += 1;
      return Object.fromEntries(ecosystemListCoins().map((coin) => [coin.coinType, { totalSupplyAtoms: "20000000000", circulatingSupplyAtoms: "15000000000" }]));
    },
    trackedPoolLaunches: async () => { launchReads += 1; return new Map(); },
    cached: true,
  });
});

test("A coin paid in USDC uses its pool's identity and starts its Home history at registration", { skip }, () => {
  const bitcoin = indexedPoolCoin(listedType("vaultBTC"))!;
  const start = bitcoin.trackingStartedAtMs!;
  const firstPrice = start + 5 * MINUTE;
  const clock = start + 15 * MINUTE;
  const step = 5 * MINUTE;
  return withFixture(async ({ admin, coins }) => {
    const history = (points: readonly (readonly [number, string])[]) => points.map(([at, price]) => ({
      coin_type: bitcoin.coinType, resolution: "5m" as const, bucket_ms: Math.floor(at / step) * step,
      usd_price: price, as_of_ms: at, source: "pyth" as const,
    }));
    const byId = `?presale=${encodeURIComponent(bitcoin.coinType)}&mobile_market=1`;
    await seedChainRead(admin, {
      prices: [{ coin_type: bitcoin.coinType, usd_price: "35000", as_of_ms: start - MINUTE, source: "pyth" }],
      price_history: history([[clock - DAY - MINUTE, "30000"], [start - MINUTE, "35000"]]),
    });
    for (const suffix of ["", "&rolling_change=1"]) {
      const before = await ok<HomeCoinsByIds>(await coins(byId + suffix), "home-coins-page");
      assert.deepEqual([before.coins[0]?.price_usd, before.coins[0]?.price_as_of_ms, before.coins[0]?.spark], [null, null, []]);
    }

    await admin.query("UPDATE blast_infra_fixture.prices SET usd_price='44000', as_of_ms=$2 WHERE coin_type=$1", [bitcoin.coinType, clock]);
    await seedChainRead(admin, { price_history: history([[firstPrice, "40000"], [clock, "44000"]]) });
    const page = await ok<HomeCoinsByIds>(await coins(byId + "&rolling_change=1"), "home-coins-page");
    const coin = page.coins[0];
    assert.ok(coin);
    assert.deepEqual([coin.coin_type, coin.venue, coin.decimals, coin.quote.symbol, coin.quote.decimals],
      [bitcoin.coinType, "bluefin", 8, "USDC", 6]);
    assert.deepEqual([coin.change_24h_bps, coin.change_24h_from_ms, coin.mobile_market?.change_1h_bps], [1000, firstPrice, null]);
    assert.deepEqual(coin.spark, [[firstPrice, "40000"], [clock, "44000"]]);
  }, { nowMs: clock });
});

const BLAST_TREASURY = "0x818d6d7026632f82367a9ca2413a5bb28aeec2a1b8dedca919ef812577b4d0a2";
const BURN_ADDRESS = `0x${"dead".padStart(64, "0")}`;

test("Tracked pool coins date Age from their package publish and share Top 10 of the node supply", { skip }, () => {
  const solo = indexedPoolCoin(listedType("SOLO"))!;
  const leaf = coreCoin(listedType("LEAF"))!;
  const published = new Map<string, number>([[solo.coinType, 1_700_000_000_000], [leaf.coinType, 1_690_000_000_000]]);
  const asked: string[] = [];
  return withFixture(async ({ admin, coins, discover, holders, now }) => {
    await seedChainRead(admin, {
      coin_balances: [
        { coin_type: solo.coinType, owner: W.anon, balance: "3000000000", updated_checkpoint: 45_000 },
        { coin_type: solo.coinType, owner: W.solo, balance: "1500000000", updated_checkpoint: 45_000 },
        // Its tracked pool's own balance is never a holder.
        { coin_type: solo.coinType, owner: solo.poolKey.slice(solo.poolKey.indexOf(":") + 1), balance: "9000000000", updated_checkpoint: 45_000 },
        // Nor is a wallet blast-infra lists as a service: Blast's treasury (the largest wallet here) and a burn address.
        { coin_type: solo.coinType, owner: BLAST_TREASURY, balance: "4500000000", updated_checkpoint: 45_000 },
        { coin_type: solo.coinType, owner: BURN_ADDRESS, balance: "1000000000", updated_checkpoint: 45_000 },
      ],
      wallet_services: [
        { owner: BLAST_TREASURY, kind: "blast", name: "Blast treasury" },
        { owner: BURN_ADDRESS, kind: "service", name: "Burn address" },
      ],
    });
    const saved = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(solo.coinType)}&presale=${encodeURIComponent(leaf.coinType)}`), "home-coins-page");
    assert.deepEqual(saved.coins.map((coin) => [coin.symbol, coin.launched_ms]), [["SOLO", 1_700_000_000_000], ["LEAF", 1_690_000_000_000]]);
    // The lists keep every holder: 4.5, 3, 1.5 and 1 of the node's 15 circulating. The treasury and the burn
    // address are tagged as listed services; only the Top 10 figure leaves them out.
    const [soloRow] = saved.coins;
    assert.deepEqual(soloRow?.top_holders.holders.map((holder) => [holder.share_bps, holder.service?.kind ?? null]), [[3_000, "blast"], [2_000, null], [1_000, null], [666, "service"]]);
    assert.equal(soloRow?.top_holders.share_bps, 6_666);
    const soloStats = (await ok<HomeCoinsPage>(await discover("?limit=50&trader_stats=1"), "home-coins-page")).coins.find((coin) => coin.coin_type === solo.coinType)?.trader_stats;
    // Top 10 without them: 3 and 1.5 of 15, 30 %; it says so.
    assert.deepEqual([soloStats?.top10_bps, soloStats?.top10_excludes_services, soloStats?.dev], [3_000, true, null], "an ecosystem coin: Top 10 of the node supply, no dev");
    // Its holders list (the coin page's Holders panel) has the same holders, tags and shares, not a 404.
    const soloHolders = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(solo.coinType)}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(soloHolders.holders.map((holder) => [holder.balance, holder.share_bps, holder.service?.name ?? null]), [["4500000000", 3_000, "Blast treasury"], ["3000000000", 2_000, null], ["1500000000", 1_000, null], ["1000000000", 666, "Burn address"]]);
    // Until the reader may read the services view (today in production), everything is as before: no tags, and
    // the treasury and burn address count in Top 10 (10 of 15), with no claim that they are left out.
    await admin.query("REVOKE SELECT ON chain_read_v1.wallet_services FROM blast_web, blast_watcher, blast_social, blast_replica");
    const unlistedStats = (await ok<HomeCoinsPage>(await discover("?limit=50&trader_stats=1"), "home-coins-page")).coins.find((coin) => coin.coin_type === solo.coinType)?.trader_stats;
    assert.deepEqual([unlistedStats?.top10_bps, unlistedStats?.top10_excludes_services], [6_666, undefined]);
    const unlisted = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(solo.coinType)}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(unlisted.holders.map((holder) => holder.service ?? null), [null, null, null, null]);
    await admin.query("GRANT SELECT ON chain_read_v1.wallet_services TO blast_web, blast_watcher, blast_social, blast_replica");

    const page = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    const launchedOf = (coinType: string) => page.coins.find((coin) => coin.coin_type === coinType)?.launched_ms;
    assert.deepEqual([launchedOf(solo.coinType), launchedOf(leaf.coinType)], [1_700_000_000_000, 1_690_000_000_000]);
    // A tracked coin with no publish time read stays undated; a Blast launch keeps its own launch.
    assert.equal(launchedOf(coreCoin(listedType("OLDIE"))!.coinType), null);
    assert.equal(page.coins.find((coin) => coin.symbol === "ORBIT")?.launched_ms, now - 2 * DAY);
    // A tracked coin's own pool gives its liquidity; another pool's never does.
    const priced = await ok<HomeCoinsPage>(await discover("?limit=50&mobile_market=1&live_metrics=1"), "home-coins-page");
    const liquidityOf = (coinType: string) => priced.coins.find((coin) => coin.coin_type === coinType)?.pool_liquidity;
    assert.deepEqual(liquidityOf(solo.coinType), { chain: "sui", pool_key: solo.poolKey, usd: "25.00", reserves_as_of_ms: 7 });
    assert.equal(liquidityOf(leaf.coinType), undefined);
    // Only tracked pool coins are ever asked for.
    const tracked = new Set<string>(trackedPoolCoins().map((coin) => coin.coinType));
    assert.ok(asked.length > 0 && asked.every((coinType) => tracked.has(coinType)));
  }, {
    trackedPoolMarket: async () => ({
      [solo.coinType]: { totalSupplyAtoms: "20000000000", circulatingSupplyAtoms: "15000000000", liquidity: { poolKey: solo.poolKey, usd: "25.00", asOfMs: 7 } },
      [leaf.coinType]: { liquidity: { poolKey: solo.poolKey, usd: "25.00", asOfMs: 7 } },
    }),
    trackedPoolLaunches: async (coinTypes) => {
      asked.push(...coinTypes);
      return new Map(coinTypes.flatMap((coinType) => (published.has(coinType) ? [[coinType, published.get(coinType)!] as const] : [])));
    },
  });
});

test("Standalone Cetus and Bluefin coins use Discover, without a presale or duplicate coin rows", { skip }, () =>
  withFixture(async ({ admin, discoverInstance, discover, coins, thread, market, holders, now }) => {
    const native = coinOf(hex("ca7"), "NATIVE");
    const blue = coinOf(hex("b1"), "BLUE");
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6)", [QUOTE]);
    const insert = async (id: string, coin: string, venue: "cetus" | "bluefin", symbol: string, { decimals = 9, slot = 0, origin = "launch" }: { decimals?: number | null; slot?: number; origin?: "launch" | "presale" } = {}) => {
      await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
        VALUES ($1,$2,$2,$3) ON CONFLICT (coin_type) DO NOTHING`, [coin,symbol,decimals]);
      await admin.query(`INSERT INTO blast_infra_fixture.vaults
        (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
        VALUES ($1,$2,$1,$3,$4,$5,$1,$6,40000,$7)`, [id,origin,coin,`${hex("f")}::${venue}::Venue`,venue,QUOTE,slot]);
    };
    await insert(hex("ca1"), native, "cetus", "NATIVE");
    await insert(hex("ca2"), native, "cetus", "NATIVE", { slot: 1 });
    // A lower vault ID in the same checkpoint is not necessarily the first
    // pool registered in chain order. It must not relabel the indexed market.
    await insert(hex("ca0"), native, "bluefin", "NATIVE", { slot: 2 });
    await insert(hex("b11"), blue, "bluefin", "BLUE");
    // A manually created vault for an existing presale coin must not duplicate it.
    await insert(hex("af11"), coinOf(P.after, "AFTR"), "bluefin", "AFTR");
    await insert(hex("b12"), coinOf(hex("bad"), "MISSING"), "bluefin", "MISSING", { decimals: null });
    await insert(hex("b13"), coinOf(hex("bad2"), "PRESALE"), "bluefin", "PRESALE", { origin: "presale" });
    // NATIVE came from a Blast bonding curve: its launch (the curve pool), live supply, holders and balances.
    const launch = hex("1a7c");
    await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      VALUES ($1,9,$2,$2,'{}',$3,39000,$4,13000000000000,3000000000000)`, [native, W.anon, `blast_curve:${launch}`, now - 3 * DAY]);
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms)
      VALUES ($1,'blast_curve',$2,$3,'migrated',39000,$4)`, [`blast_curve:${launch}`, native, QUOTE, now - 3 * DAY]);
    const setTarget = (target: string) => admin.query("UPDATE pools SET params=jsonb_build_object('graduation_target',$2::text) WHERE pool_key=$1", [`blast_curve:${launch}`, target]);
    await seedChainRead(admin, {
      prices: [{ coin_type: native, usd_price: "0.1", as_of_ms: now, source: "pool" }],
      activity: [activity("trade_buy", W.anon, null, now - MINUTE, { checkpoint: 49999, coin_type: native, coin_amount: "1000000000", quote_amount: "20000", usd_value: "0.02" })],
      coin_balances: [
        { coin_type: native, owner: W.anon, balance: "2500000000000", updated_checkpoint: 45_000 },
        { coin_type: native, owner: W.jules, balance: "500000000000", updated_checkpoint: 45_000 },
        // 0x0's burned balance: the view lists it, the live supply already left it out, so it is never a holder.
        { coin_type: native, owner: hex("0"), balance: "3000000000000", updated_checkpoint: 45_000 },
      ],
      coin_holder_history: [{ coin_type: native, checkpoint: 45_000, timestamp_ms: now - HOUR, holders: 7 }],
    });
    // NATIVE's curve had to raise 999 USDC ($999) to graduate: dust, off Home and out of the count.
    await setTarget("999000000");
    const withoutNative = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    assert.equal(withoutNative.coins.some((coin) => coin.coin_type === native), false);
    await setTarget("8000000000");
    const page = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    assert.equal(page.total, withoutNative.total + 1);
    const standalone = page.coins.filter((coin) => coin.presale_id === null && !TRACKED_SYMBOLS.includes(coin.symbol));
    assert.deepEqual(standalone.map((coin) => coin.symbol).sort(), ["BLUE", "NATIVE"]);
    const coin = standalone.find((coin) => coin.coin_type === native)!;
    assert.equal(coin.sale, null);
    assert.equal(coin.venue, "cetus");
    assert.equal(coin.lifecycle, "migrated");
    assert.equal(coin.tradable, true);
    assert.equal(coin.price_usd, "0.1");
    // A curve coin has no sale terms: its FDV is the price times its total supply ($0.10 × 13,000 whole coins), above the dust line.
    assert.equal(coin.fdv_usd, "1300.00");
    // A graduated coin stays on Home down to a $500 market cap (`HOME_GRADUATED_DUST_USD`), not the $1,000
    // line. Market cap reads live supply (10,000 coins): at $650 NATIVE is listed and counted, at $490 it is dust.
    const atPrice = async (usd: string) => {
      await admin.query("UPDATE blast_infra_fixture.prices SET usd_price = $2 WHERE coin_type = $1", [native, usd]);
      return ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    };
    const small = await atPrice("0.065");
    assert.equal(small.coins.some((listed) => listed.coin_type === native), true, "a $650 graduate stays");
    assert.equal(small.total, page.total);
    const under = await atPrice("0.049");
    assert.equal(under.coins.some((listed) => listed.coin_type === native), false, "a $490 graduate is dust");
    assert.equal(under.total, page.total - 1);
    await atPrice("0.1");
    // The curve coin's card: its launch page, age, holders and top 10 against live supply.
    assert.deepEqual([coin.launch_id, coin.launched_ms, coin.holders], [launch, now - 3 * DAY, 7]);
    assert.deepEqual(coin.top_holders.holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : "wallet", holder.share_bps]), [["wallet", 2500], ["jules", 500]]);
    assert.equal(coin.top_holders.share_bps, 3000);
    assert.equal(standalone.find((coin) => coin.coin_type === blue)!.launch_id, null);
    assert.deepEqual([coin.activity.events,coin.activity.buyers], [1,1]);
    assert.equal(coin.rank.why, "1 participant · 1 trade in the last 24h in its pool");
    assert.equal(page.coins.filter((coin) => coin.symbol === "AFTR").length, 1);
    // Bonding curves still filling have no vault yet; Graduating lists them from their curve pool.
    const curveCoin = async (id: string, symbol: string, reserve: string, target: string | null, lifecycle = "live") => {
      const coinType = coinOf(hex(id), symbol);
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,$2,$2,9)", [coinType, symbol]);
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,$7,41000,$4,$5,$6)`, [`blast_curve:${hex(`${id}0`)}`, coinType, QUOTE, now - DAY, reserve, target === null ? null : { graduation_target: target }, lifecycle]);
      return coinType;
    };
    // 5,600 of 8,000 USDC: 70%. 900 of 999 USDC is further along, but its target is dust. One target is unknown.
    const seventy = await curveCoin("c70", "SEVENTY", "5600000000", "8000000000");
    // Ready to migrate counts whatever its reserve reads.
    await curveCoin("c99", "READY", "100000000", "8000000000", "migration_ready");
    // No floor: 28% lists too. LOW traded today; DORMANT, at 40%, has never traded.
    const low = await curveCoin("c28", "LOW", "2240000000", "8000000000");
    await curveCoin("c40", "DORMANT", "3200000000", "8000000000");
    // Graduating reads its curves' own trades.
    await seedChainRead(admin, {
      activity: [
        activity("trade_buy", W.anon, null, now - 2 * MINUTE, { checkpoint: 49998, coin_type: seventy, coin_amount: "1000000000", quote_amount: "5000000", usd_value: "5" }),
        activity("trade_buy", W.anon, null, now - 3 * MINUTE, { checkpoint: 49997, coin_type: low, coin_amount: "1000000000", quote_amount: "5000000", usd_value: "5" }),
      ],
      coin_balances: [
        { coin_type: seventy, owner: W.jules, balance: "4000000000", updated_checkpoint: 45_000 },
        // The curve holds the unsold coins: never a holder.
        { coin_type: seventy, owner: hex("c700"), balance: "900000000000", updated_checkpoint: 45_000 },
      ],
    });
    // A curve still filling has its holders list too.
    await admin.query("INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0) VALUES ($1,9,$2,$2,'{}',$3,41000,$4,1000000000000,0)", [seventy, W.anon, `blast_curve:${hex("c700")}`, now - DAY]);
    const seventyHolders = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(seventy)}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(seventyHolders.holders.map((holder) => [holder.balance, holder.share_bps]), [["4000000000", 40]]);
    // A presale's token keeps its presale: a curve on it never makes it a Graduating curve.
    const presaleToken = page.coins.find((coin) => coin.presale_id !== null)!.coin_type;
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'SALE','SALE',9) ON CONFLICT DO NOTHING", [presaleToken]);
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,'7000000000',$5)`, [`blast_curve:${hex("c5a0")}`, presaleToken, QUOTE, now - DAY, { graduation_target: "8000000000" }]);
    await curveCoin("c90", "DUSTY", "900000000", "999000000");
    await curveCoin("c0", "NOTARGET", "1", null);
    // NATIVE's Cetus pool opened two days ago: when it graduated.
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms)
      VALUES ($1,'cetus',$2,$3,'live',40000,$4)`, [`cetus:${hex("ca1")}`, native, QUOTE, now - 2 * DAY]);
    // CROWD's sale settled five days ago and its Cetus pool opened four days ago: the pool is when it graduated.
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms)
      VALUES ($1,'cetus',$2,$3,'live',40000,$4)`, [`cetus:${hex("ca2")}`, coinOf(P.crowd, "CROWD"), QUOTE, now - 4 * DAY]);
    // More traded curves than the list holds, each with a dust or unknown target: the rank would drop them, so none takes a slot.
    const junk = await Promise.all(Array.from({ length: HOME_CLOSEST_CURVES + 1 }, (_, i) => {
      const id = `b${i.toString(16).padStart(3, "0")}`;
      return i % 2 === 0 ? curveCoin(id, `DUST${i}`, "900000000", "999000000") : curveCoin(id, `NONE${i}`, "1", null);
    }));
    await seedChainRead(admin, {
      activity: junk.map((coin_type, i) => activity("trade_buy", W.anon, null, now - 4 * MINUTE, { checkpoint: 49_000 + i, coin_type, coin_amount: "1000000000", quote_amount: "5000000", usd_value: "5" })),
    });
    const almost = await ok<HomeCoinsPage>(await discover("?stage=almost&sort=progress&curve=1&limit=50"), "home-coins-page");
    const statsAt = async (query: string) => (await ok<HomeCoinsPage>(await discover(`?stage=almost&sort=progress&curve=1&trader_stats=1&${query}`), "home-coins-page"))
      .coins.find((coin) => coin.symbol === "SEVENTY");
    // A filling curve: jules's 4 of the 1,000 live supply (the curve's own balance is no holder), a launcher holding none who never sold, its $5 buy.
    const seventyRow = await statsAt("limit=50");
    // Its liquidity is the 5,600 USDC buyers paid in, never the curve's virtual reserve, and only for a read that asks.
    // A tab open before the field shipped asks without `curve_liquidity=1`: it must not get a field it rejects.
    assert.equal((await statsAt("limit=50&mobile_market=1&live_metrics=1"))?.curve_liquidity, undefined);
    const seventyMoney = await statsAt("limit=50&mobile_market=1&live_metrics=1&curve_liquidity=1");
    assert.deepEqual([seventyMoney?.curve_liquidity, seventyMoney?.pool_liquidity], [{ usd: "5600.00" }, undefined]);
    assert.deepEqual(seventyRow?.trader_stats, { top10_bps: 40, dev: { bps: 0, sold: false }, net_usd: "5.00", net_as_of_ms: seventyRow?.activity.to_ms, top10_excludes_services: true }, "a curve's net is counted to the activity window's end");
    await seedChainRead(admin, {
      activity: [activity("trade_sell", W.anon, null, now - MINUTE, { checkpoint: 49999, tx_slot: 1, coin_type: seventy, coin_amount: "500000000", quote_amount: "2000000", usd_value: "2" })],
      coin_balances: [{ coin_type: seventy, owner: W.anon, balance: "10000000000", updated_checkpoint: 45_000 }],
    });
    const sold = await statsAt("limit=49");
    assert.deepEqual(sold?.trader_stats, { top10_bps: 140, dev: { bps: 100, sold: true }, net_usd: "3.00", net_as_of_ms: sold?.activity.to_ms, top10_excludes_services: true }, "the launcher's own sell marks the dev sold");
    // The fee cap moves to jules, who holds 4 and never sold: the figures are the new dev's, and none once no wallet owns the cap.
    const ownedBy = (dev: string | null) => admin.query("UPDATE coins SET metadata=jsonb_build_object('dev',$1::text) WHERE coin_type=$2", [dev, seventy]);
    await ownedBy(W.jules);
    assert.deepEqual((await statsAt("limit=47"))?.trader_stats?.dev, { bps: 40, sold: false }, "a moved fee cap moves the dev's share and sells with it");
    // The launcher holds 1%, bought 0.1% and sold half of that. Passing the cap on does not hide that, for a read that asks.
    assert.deepEqual((await statsAt("limit=47&launcher=1"))?.trader_stats?.launcher, { bps: 100, sold: true, bought_bps: 10, sold_bps: 5 });
    await ownedBy(null);
    assert.equal((await statsAt("limit=46"))?.trader_stats?.dev, null, "a cap no wallet owns leaves no dev, never the launcher");
    await ownedBy(`0x${"0".repeat(64)}`);
    assert.equal((await statsAt("limit=44"))?.trader_stats?.dev, null, "a burned cap is nobody's: burned coins are not a dev's share");
    await ownedBy(W.anon);
    assert.equal((await statsAt("limit=45&launcher=1"))?.trader_stats?.launcher, undefined, "while the launcher is the dev, dev has its figures");
    assert.equal((await discover("?stage=almost&sort=progress&curve=1&limit=50&launcher=2")).status, 400);
    // Once blast-infra writes the curve's minutes with their buy side, its net is that pool's bought less sold USDC,
    // cut at the window's first minute: 7 bought and 2 sold five minutes ago, 4 sold two hours ago, and a stale slot.
    const minuteOf = (at: number) => Math.floor(at / MINUTE) * MINUTE;
    await admin.query(`INSERT INTO blast_infra_fixture.pool_activity_sides VALUES ($1,$2,'9000000','7000000'), ($1,$3,'4000000','0'), ($1,$4,'999000000','0')`,
      [`blast_curve:${hex("c700")}`, minuteOf(now - 5 * MINUTE), minuteOf(now - 2 * HOUR), minuteOf(now - DAY - 30 * MINUTE)]);
    const pooled = await statsAt("limit=48");
    assert.deepEqual(pooled?.trader_stats, { top10_bps: 140, dev: { bps: 100, sold: true }, net_usd: "1.00", net_as_of_ms: pooled?.activity.to_ms, top10_excludes_services: true }, "a curve's day net from its pool's sides");
    assert.equal((await statsAt("limit=48&window=1h"))?.trader_stats?.net_usd, "5.00", "the hour holds only the last minutes");
    // Curves traded in the last 24 hours lead by progress, then the rest: a dormant curve never tops a live one.
    assert.deepEqual(almost.coins.map((coin) => coin.symbol), ["SEVENTY", "LOW", "READY", "DORMANT"], "no presale token, dust target or unknown target");
    const seventyCoin = almost.coins[0];
    assert.deepEqual([seventyCoin?.curve, seventyCoin?.tradable, seventyCoin?.graduated_ms, seventyCoin?.activity.events], [{ lifecycle: "live", progress_bps: 7_000, quote_remaining: "2400000000" }, false, null, 1]);
    assert.equal(almost.coins[2]?.curve?.lifecycle, "migration_ready");
    // Every other stage leaves curves still filling out: about a thousand of them made the default read time out (#71).
    const all = await ok<HomeCoinsPage>(await discover("?sort=progress&limit=50"), "home-coins-page");
    assert.equal(all.coins.some((coin) => ["SEVENTY", "LOW", "DORMANT", "READY", "NOTARGET"].includes(coin.symbol)), false, "no curve still filling outside Graduating");
    assert.ok(all.coins.every((coin) => !("curve" in coin)), "the curve fields are opt-in");
    // A coin on the tracked pool list that also launched on Blast is a real graduate: its launch vault wins over the tracked row.
    const ecosystemGraduate = TRACKED.find((coin) => !listedMeme(coin.coinType))!;
    await insert(hex("ec1"), ecosystemGraduate.coinType, "cetus", ecosystemGraduate.symbol);
    const graduated = await ok<HomeCoinsPage>(await discover("?stage=graduated&sort=market_cap&curve=1&limit=50"), "home-coins-page");
    assert.ok(graduated.coins.every((coin) => coin.lifecycle === "migrated" && coin.curve?.lifecycle !== "live"), "no sale and no curve still filling");
    assert.deepEqual(graduated.coins.find((coin) => coin.coin_type === native)?.curve, { lifecycle: "migrated", progress_bps: 10_000, quote_remaining: "0" });
    assert.equal(graduated.coins.find((coin) => coin.coin_type === native)?.graduated_ms, now - 2 * DAY);
    assert.equal(graduated.coins.find((coin) => coin.symbol === "BLUE")?.curve, null, "a coin that never had a curve");
    // Graduated holds migrated curves, migrated sales and the listed meme coins, never another ecosystem coin, which Trending still lists.
    const memes: readonly string[] = TRACKED.filter((coin) => listedMeme(coin.coinType)).map((coin) => coin.symbol);
    const ecosystem = TRACKED_SYMBOLS.filter((symbol) => !memes.includes(symbol));
    assert.deepEqual(graduated.coins.filter((coin) => TRACKED_SYMBOLS.includes(coin.symbol)).map((coin) => coin.symbol).sort(), [...memes, ecosystemGraduate.symbol].sort());
    assert.ok(["NATIVE", "ORBIT"].every((symbol) => symbols(graduated.coins).includes(symbol)), "a curve graduate and a sale graduate");
    // A sale that migrated graduated here too, so it carries when: its own DEX pool, or its migration event while no pool is indexed.
    assert.equal(graduated.coins.find((coin) => coin.symbol === "CROWD")?.graduated_ms, now - 4 * DAY, "the sale's pool, not its settlement");
    assert.equal(graduated.coins.find((coin) => coin.symbol === "ORBIT")?.graduated_ms, now - 2 * DAY, "no pool row: its migration event");
    // A sale still raising has not graduated, so it carries no time at all.
    const raising = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&curve=1&limit=50"), "home-coins-page");
    const halo = raising.coins.find((coin) => coin.symbol === "HALO");
    assert.ok(halo, "the open sale is listed on Trending");
    assert.equal(halo.graduated_ms, null);
    assert.equal(graduated.total, graduated.coins.length, "the count is taken after the ecosystem coins leave");
    const trending = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&limit=50"), "home-coins-page");
    const rest = await ok<HomeCoinsPage>(await discover(`?sort=relevant&presales=1&limit=50&cursor=${encodeURIComponent(trending.next_cursor!)}`), "home-coins-page");
    assert.equal(rest.next_cursor, null);
    assert.ok(ecosystem.every((symbol) => symbols([...trending.coins, ...rest.coins]).includes(symbol)), "ecosystem coins stay on Trending");
    // Dust stays hidden on every stage and every order.
    for (const stage of ["all", "almost", "graduated"]) for (const sort of ["relevant", "progress", "market_cap", "last_trade"]) {
      const listed = await ok<HomeCoinsPage>(await discover(`?stage=${stage}&sort=${sort}&limit=50`), "home-coins-page");
      assert.equal(listed.coins.some((coin) => coin.symbol === "DUSTY"), false, `${stage} ${sort}`);
    }
    const sales = await ok<HomeCoinsByIds>(await coins(`?presale=${P.halo}&presale=${P.after}`), "home-coins-page");
    assert.deepEqual(symbols(sales.coins), ["HALO", "AFTR"]);
    assert.ok(sales.coins.every((coin) => coin.presale_id !== null && coin.sale !== null));
    // A saved curve coin is asked for by its coin type, beside sales; an unknown type is missing.
    const unknownType = coinOf(hex("dead"), "GONE");
    const saved = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(native)}&presale=${P.halo}&presale=${encodeURIComponent(unknownType)}`), "home-coins-page");
    assert.deepEqual([symbols(saved.coins), saved.missing], [["NATIVE", "HALO"], [unknownType]]);
    assert.equal(saved.pool_volumes?.[native]?.[0]?.atoms, "20000");
    // Its thread, asked by coin type.
    const curve = await ok<HomeThreadPage>(await thread(`?coin=${encodeURIComponent(native)}`), "home-thread-page");
    assert.deepEqual([curve.presale_id, curve.coin_type, keysOf(curve.participants), curve.totals.events], [null, native, [`w:${W.anon}`], 1]);
    for (const bad of ["?coin=abc", `?coin=${encodeURIComponent(native)}&presale=${P.orbit}`]) assert.equal((await thread(bad)).status, 400, bad);
    // Its coin page separates total supply for FDV from the live supply for holder shares.
    const nativeMarket = await ok<HomeCoinMarket>(await market(`?coin=${encodeURIComponent(native)}`), "home-coin-market");
    assert.deepEqual([nativeMarket.supply, nativeMarket.fdv_usd, nativeMarket.market_cap_usd], [{ total: "13000000000000", escrowed: "0", circulating: "10000000000000" }, "1300.00", "1000.00"]);
    const nativeHolders = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(native)}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(nativeHolders.holders.map((holder) => holder.share_bps), [2500, 500]);
    // Only a coin Home does not know is missing, and a hidden sale's coin stays unknown.
    for (const coinType of [unknownType, coinOf(P.incomplete, "INC")]) assert.equal((await holders(`?coin=${encodeURIComponent(coinType)}&limit=10`)).status, 404, coinType);

    const shared = createPublicPresaleReader(() => now);
    const fromInstance = () => discoverInstance({ shared });
    const cached = await ok<HomeCoinsPage>(await fromInstance()("?stage=almost&sort=progress&curve=1&limit=50"), "home-coins-page");
    await admin.query("UPDATE pools SET lifecycle = 'migrated' WHERE coin_type = $1 AND venue = 'blast_curve'", [seventy]);
    const fresh = await ok<HomeCoinsPage>(await discover("?stage=almost&sort=progress&curve=1&limit=50"), "home-coins-page");
    assert.ok(fresh.coins.every((coin) => coin.coin_type !== seventy));
    const fromFacts = await ok<HomeCoinsPage>(await fromInstance()("?stage=almost&sort=progress&curve=1&limit=49"), "home-coins-page");
    assert.deepEqual(fromFacts, cached, "a second instance uses the cached curve and its original activity");
  }));

test("The five-minute volume of a live curve rides only when asked, under its own cache key", { skip }, () =>
  withFixture(async ({ admin, coins, discover, now }) => {
    const curve = hex("c260");
    const fives = coinOf(hex("c26"), "FIVES");
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'FIVES','FIVES',9), ($2,'USD Coin','USDC',6)", [fives, QUOTE]);
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,'5600000000',$5)`, [`blast_curve:${curve}`, fives, QUOTE, now - DAY, { graduation_target: "8000000000" }]);
    await admin.query(`CREATE TABLE blast_infra_fixture.dex_swap_volume_coverage (checkpoint bigint NOT NULL, started_at_ms bigint NOT NULL);
      CREATE VIEW chain_read_v1.dex_swap_volume_coverage AS SELECT * FROM blast_infra_fixture.dex_swap_volume_coverage;
      GRANT SELECT ON chain_read_v1.dex_swap_volume_coverage TO blast_replica, blast_web`);
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_coverage VALUES ($1, $2)", [checkpoint, now - DAY]);
    const buy = (agoMs: number, at: number, usd: string) => activity("trade_buy", W.jules, null, now - agoMs, { checkpoint: at, coin_type: fives, coin_amount: "1000000000", quote_amount: `${usd}000000`, usd_value: usd, venue: "blast_curve" });
    await seedChainRead(admin, { activity: [buy(2 * MINUTE, 49_998, "5"), buy(10 * MINUTE, 49_990, "70")] });
    const volumeOf = (rows: readonly HomeCoin[]) => {
      const row = rows.find((coin) => coin.symbol === "FIVES");
      return [row?.symbol, row?.volume_5m?.usd, row?.volume_5m?.usd_complete];
    };
    const listed = async (flags: string) => volumeOf((await ok<HomeCoinsPage>(await discover(`?stage=almost&sort=progress&curve=1&limit=50${flags}`), "home-coins-page")).coins);
    const byId = async (flags: string) => volumeOf((await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(fives)}${flags}`), "home-coins-page")).coins);
    // The buy ten minutes ago is not in it. Each reader's second answer would show the first one's entry if they shared a key.
    const asked = ["FIVES", "5", true];
    const strict = ["FIVES", undefined, undefined];
    assert.deepEqual([await listed("&recent_volume=1"), await listed("")], [asked, strict]);
    assert.deepEqual([await byId(""), await byId("&recent_volume=1")], [strict, asked]);
  }, { cached: true }));

test("Top 25 and the launcher ride trader stats only when asked, each under its own cache key", { skip }, () =>
  withFixture(async ({ admin, coins, discover, now }) => {
    const curve = hex("c250");
    const tops = coinOf(hex("c25"), "TOPS");
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'TOPS','TOPS',9), ($2,'USD Coin','USDC',6)", [tops, QUOTE]);
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,'5600000000',$5)`, [`blast_curve:${curve}`, tops, QUOTE, now - DAY, { graduation_target: "8000000000" }]);
    // 1,000 tokens live; the launcher passed its fee cap to jules. Neither holds any.
    await admin.query("INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0) VALUES ($1,9,$2,$2,jsonb_build_object('dev',$5::text),$3,41000,$4,1000000000000,0)",
      [tops, W.anon, `blast_curve:${curve}`, now - DAY, W.jules]);
    // 30 wallets holding 30, 29, ..., 1 tokens, and the curve's unsold coins, never a holder.
    await seedChainRead(admin, {
      activity: [activity("trade_buy", W.jules, null, now - 2 * MINUTE, { checkpoint: 49998, coin_type: tops, coin_amount: "1000000000", quote_amount: "5000000", usd_value: "5" })],
      coin_balances: [
        ...Array.from({ length: 30 }, (_, i) => ({ coin_type: tops, owner: hex(`d${(i + 1).toString(16).padStart(3, "0")}`), balance: `${30 - i}000000000`, updated_checkpoint: 45_000 })),
        { coin_type: tops, owner: curve, balance: "500000000000", updated_checkpoint: 45_000 },
      ],
    });
    const query = "?stage=almost&sort=progress&curve=1&trader_stats=1&limit=50";
    const statsOf = async (response: Promise<Response>) => (await ok<HomeCoinsPage>(await response, "home-coins-page")).coins.find((coin) => coin.symbol === "TOPS")?.trader_stats;
    // Top 10: 30 down to 21, 255 of 1,000. Top 25: 30 down to 6, 450 of 1,000. Without top25=1 the stats keep their old shape.
    const plain = await statsOf(discover(query));
    // The fixture ships blast-infra's service list, so Top 10 says it leaves those wallets out.
    assert.deepEqual(plain, { top10_bps: 2_550, dev: { bps: 0, sold: false }, net_usd: "5.00", net_as_of_ms: plain?.net_as_of_ms, top10_excludes_services: true });
    assert.equal(plain && "top25_bps" in plain, false, "a tab that did not ask keeps its strict shape");
    // Both reads are cached (this process and the fleet): each answer keeps its own entry, in either order.
    assert.deepEqual(await statsOf(discover(`${query}&top25=1`)), { ...plain, top25_bps: 4_500 }, "Top 25 asked for, Top 10 unchanged");
    const launcher = { bps: 0, sold: false, bought_bps: 0, sold_bps: 0 };
    assert.deepEqual(await statsOf(discover(`${query}&launcher=1`)), { ...plain, launcher });
    assert.deepEqual(await statsOf(discover(query)), plain, "neither answer reaches a reader that did not ask");
    assert.equal((await statsOf(discover(`${query.replace("&trader_stats=1", "")}&top25=1`))), undefined, "top25=1 alone carries no stats");
    // The by-ids read (the Watchlist) takes the same flag, under its own key.
    const byIds = async (flags: string) => (await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(tops)}&trader_stats=1${flags}`), "home-coins-page")).coins[0]?.trader_stats;
    assert.equal(await byIds("").then((stats) => stats && "top25_bps" in stats), false);
    assert.equal((await byIds("&top25=1"))?.top25_bps, 4_500);
    assert.deepEqual((await byIds("&launcher=1"))?.launcher, launcher);
    assert.equal(await byIds("").then((stats) => stats && ("top25_bps" in stats || "launcher" in stats)), false, "cached apart");
    // The flag is parsed on every read: a bad value is refused even where no trader stats were asked for.
    assert.equal((await discover("?stage=almost&sort=progress&curve=1&limit=50&top25=2")).status, 400, "top25=2 without trader_stats=1");
    assert.equal((await coins(`?presale=${encodeURIComponent(tops)}&top25=2`)).status, 400, "by ids, top25=2 without trader_stats=1");
    for (const bad of ["top25=0", "top25=true", "top25=1&top25=1"]) {
      assert.equal((await discover(`${query}&${bad}`)).status, 400, bad);
      assert.equal((await coins(`?presale=${encodeURIComponent(tops)}&trader_stats=1&${bad}`)).status, 400, bad);
    }
  }, { cached: true }));

test("Trending with presales: upcoming, live and ended sales in their bounds, savers counted from verified accounts only", { skip }, () =>
  withFixture(async ({ admin, discover, now, replica }) => {
    const S = { soon: hex("5007"), pend: hex("9e7d"), unsaved: hex("9e7e"), far: hex("fa7"), ended: hex("e7d"), old: hex("01d"), cancelled: hex("ca7c"), testSui: hex("7e51"), dust: hex("d057") } as const;
    const ENDED = { id: S.ended, symbol: "ENDED" };
    await seedChainRead(admin, {
      presales: [
        presale(S.soon, "SOON", "open", { start_ms: now + 3 * HOUR, end_ms: now + 2 * DAY }),
        presale(S.pend, "PEND", "pending", {}),
        presale(S.unsaved, "NOSAVE", "pending", {}),
        presale(S.far, "FAR", "open", { start_ms: now + 40 * DAY, end_ms: now + 41 * DAY }),
        presale(S.ended, "ENDED", "funded", { start_ms: now - 3 * DAY, end_ms: now - 2 * HOUR, participants: 1 }),
        presale(S.old, "OLD", "funded", { start_ms: now - 9 * DAY, end_ms: now - 3 * DAY }),
        presale(S.cancelled, "CNCL", "cancelled", { start_ms: now + HOUR, end_ms: now + DAY }),
        presale(S.testSui, "TSUI", "open", { start_ms: now + HOUR, end_ms: now + DAY, quote_type: CREATE_TEST_SUI_QUOTE_TYPE, quote_symbol: "TEST_SUI", quote_decimals: 9 }),
        // A $500 target: dust before it raises anything.
        presale(S.dust, "DUST", "open", { start_ms: now + 2 * HOUR, end_ms: now + DAY, raise_target: "500000000" }),
      ],
      activity: [commit(W.ben, ENDED, 50, now - 3 * HOUR)],
    });
    await admin.query(advanceWatermark(checkpoint, 0, "presale"));
    // One account with no X link: its saves never count.
    await admin.query(
      `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, privacy, sharing_since, onboarded_at)
       VALUES ($1, $2, 'nox', 'Name nox', 'public', NULL, now())`,
      [uuid(0x200), did("nox")],
    );
    await admin.query(
      `INSERT INTO social_watchlist (account_id, presale_id, created_at) VALUES
       ($1, $5, now() - interval '3 days'), ($2, $5, now() - interval '2 hours'), ($3, $5, now() - interval '10 minutes'), ($4, $5, now()),
       ($1, $6, now()), ($1, $7, now()), ($1, $8, now()), ($1, $9, now()), ($1, $10, now())`,
      [A.maya, A.leo, A.jules, uuid(0x200), S.soon, S.pend, S.far, S.cancelled, S.testSui, S.dust],
    );
    // A coin saved by its type (0163) is not a presale: the view skips it.
    await admin.query("INSERT INTO social_watchlist (account_id, presale_id) VALUES ($1, $2)", [A.leo, coinOf(P.orbit, "ORBIT")]);

    // The replica reads counts only, never the rows behind them.
    const savers = await replica.read<Record<string, unknown>>("SELECT * FROM social_presale_savers ORDER BY presale_id");
    assert.deepEqual(savers.rows.find((row) => row.presale_id === S.soon), { presale_id: S.soon, savers: 3, gained_1h: 1, gained_24h: 2 });
    assert.equal(savers.rows.some((row) => !/^0x[0-9a-f]{64}$/.test(String(row.presale_id))), false);

    const trending = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&limit=50"), "home-coins-page");
    const shown = symbols(trending.coins);
    for (const symbol of ["SOON", "PEND", "ENDED", "HALO"]) assert.ok(shown.includes(symbol), `${symbol} is on Trending`);
    for (const symbol of ["NOSAVE", "FAR", "OLD", "CNCL", "TSUI", "DUST"]) assert.ok(!shown.includes(symbol), `${symbol} is not`);
    const soon = trending.coins.find((coin) => coin.symbol === "SOON")!;
    assert.deepEqual([soon.sale?.savers, soon.rank.why, soon.tradable], [3, "3 saved · opens in 3h", false]);
    assert.equal(trending.coins.find((coin) => coin.symbol === "PEND")?.rank.why, "1 saved · not scheduled");
    // Commits attribute by presale id, claims never; a sale's own people only.
    const ended = trending.coins.find((coin) => coin.symbol === "ENDED")!;
    assert.deepEqual([ended.activity.participants, ended.activity.backers], [1, 1]);
    // Maya's two wallets are one backer.
    assert.equal(trending.coins.find((coin) => coin.symbol === "HALO")?.activity.backers, 2);

    // Keyset pages over the mixed list, under both Trending orders: the same items as one page, none twice.
    for (const sort of ["relevant", "trending"]) {
      const whole = symbols((await ok<HomeCoinsPage>(await discover(`?sort=${sort}&presales=1&limit=50`), "home-coins-page")).coins);
      const paged: string[] = [];
      let cursor: string | null = null;
      do {
        const page: HomeCoinsPage = await ok<HomeCoinsPage>(await discover(`?sort=${sort}&presales=1&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`), "home-coins-page");
        paged.push(...symbols(page.coins));
        cursor = page.next_cursor;
      } while (cursor);
      assert.deepEqual(paged, whole, sort);
    }

    // Without the flag, or on any other order, no presale that is not trading yet.
    const notTrading = ["SOON", "PEND", "ENDED", "HALO"];
    // Home's Trending (`sort=trending`) takes the same candidates as the legacy relevance order.
    const byVolume = symbols((await ok<HomeCoinsPage>(await discover("?sort=trending&presales=1&limit=50"), "home-coins-page")).coins);
    assert.deepEqual([...byVolume].sort(), [...shown].sort());
    for (const query of ["?sort=relevant&limit=50", "?sort=trending&limit=50", "?sort=held&presales=1&limit=50", "?sort=newest&presales=1&limit=50"]) {
      const page = await ok<HomeCoinsPage>(await discover(query), "home-coins-page");
      assert.deepEqual(symbols(page.coins).filter((symbol) => notTrading.includes(symbol)), [], query);
    }
    // Filters still apply: a sale not trading yet is never tradable.
    const tradable = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&tradable=1&limit=50"), "home-coins-page");
    assert.deepEqual(symbols(tradable.coins).filter((symbol) => notTrading.includes(symbol)), []);
  }));

test("Trending with presales: live curves traded in the window rank beside every coin; idle, dust and other orders stay off", { skip }, () =>
  withFixture(async ({ admin, discover, now }) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6)", [QUOTE]);
    // Live USDC curves, 2,000 of 8,000 USDC (25%), a billion whole coins each.
    const curve = async (id: string, symbol: string, usdPrice: string, tradedAgoMs: number, cp: number, kind = "trade_buy") => {
      const coinType = coinOf(hex(id), symbol);
      const poolKey = `blast_curve:${hex(`${id}0`)}`;
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,$2,$2,9)", [coinType, symbol]);
      await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
        VALUES ($1,9,$2,$2,'{}',$3,41000,$4,1000000000000000000,0)`, [coinType, W.anon, poolKey, now - 2 * DAY]);
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,'2000000000',$5)`, [poolKey, coinType, QUOTE, now - 2 * DAY, { graduation_target: "8000000000" }]);
      await seedChainRead(admin, {
        prices: [{ coin_type: coinType, usd_price: usdPrice, as_of_ms: now - MINUTE, source: "pool" }],
        // Under the market watermark, as a committed curve trade, unless the caller passes a later checkpoint.
        activity: [activity(kind, W.anon, null, now - tradedAgoMs, { checkpoint: cp, coin_type: coinType, coin_amount: "1000000000", quote_amount: "50000000", usd_value: "50", venue: "blast_curve" })],
      });
      return coinType;
    };
    // $5,000 market caps: HOT traded 10 minutes ago, WARM 3 hours ago, COLD 2 days ago. TINY traded, but its market cap is $500: dust.
    const hot = await curve("c401", "HOT", "0.000005", 10 * MINUTE, 49_990);
    await curve("c402", "WARM", "0.000005", 3 * HOUR, 49_991);
    const cold = await curve("c403", "COLD", "0.000005", 2 * DAY, 49_992);
    await curve("c404", "TINY", "0.0000005", 5 * MINUTE, 49_993);
    // SOLD only had a sell, which counts. LATE's buy sits above the market watermark, not yet committed.
    await curve("c405", "SOLD", "0.000005", 2 * HOUR, 49_994, "trade_sell");
    await curve("c406", "LATE", "0.000005", 5 * MINUTE, checkpoint + 1_000);
    const curves = ["HOT", "WARM", "COLD", "TINY", "SOLD", "LATE"];
    const shownCurves = (page: HomeCoinsPage) => symbols(page.coins).filter((symbol) => curves.includes(symbol));

    const day = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&curve=1&limit=50"), "home-coins-page");
    assert.deepEqual(shownCurves(day).sort(), ["HOT", "SOLD", "WARM"], "traded in the last 24h, under the watermark, and not dust");
    const hotCoin = day.coins.find((coin) => coin.coin_type === hot)!;
    assert.deepEqual([hotCoin.curve, hotCoin.lifecycle, hotCoin.venue], [{ lifecycle: "live", progress_bps: 2_500, quote_remaining: "6000000000" }, "migrated", "blast_curve"]);
    assert.deepEqual([hotCoin.activity.participants, hotCoin.rank.why], [1, "1 participant · 1 trade in the last 24h in its pool"]);
    // The same score as every coin: active coins in score order, HOT ahead of WARM on freshness alone.
    const active = day.coins.filter((coin) => coin.activity.participants > 0).map((coin) => coin.rank.score);
    assert.deepEqual(active, [...active].sort((a, b) => b - a));
    assert.ok(symbols(day.coins).indexOf("HOT") < symbols(day.coins).indexOf("WARM"));

    const hour = await ok<HomeCoinsPage>(await discover("?window=1h&sort=relevant&presales=1&limit=50"), "home-coins-page");
    assert.deepEqual(shownCurves(hour), ["HOT"], "only the curve traded in the last hour");

    // COLD last traded two days ago, so no Trending list holds it. A paid spot must still reach it.
    await admin.query(`INSERT INTO mission_control_promoted_coin
        (coin_key,buyer_address,amount_mist,price_version,hours,state,digest,started_at,ends_at)
      VALUES ($1,$2,25000000000,'2026-12-11',24,'paid',$3,to_timestamp($4/1000.0),to_timestamp($5/1000.0))`,
    [cold, W.anon, "8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", now - HOUR, now + 23 * HOUR]);
    const trending = async (suffix: string, limit = 50) => {
      const { coins, total } = await ok<HomeCoinsPage>(await discover(`?sort=trending&presales=1&limit=${limit}` + suffix), "home-coins-page");
      return { coins, total };
    };
    const organic = await trending("");
    const promotedRead = process.env.BLAST_PROMOTED_SPOTS_READ;
    try {
      assert.deepEqual(await trending("&promoted=1"), organic, "the read is off");
      process.env.BLAST_PROMOTED_SPOTS_READ = "1";
      const paid = await trending("&promoted=1");
      assert.deepEqual(symbols(paid.coins), symbols(organic.coins).toSpliced(1, 0, "COLD"), "second place, and every other coin in its order");
      assert.deepEqual(paid.coins.map((coin) => coin.promoted_until_ms).filter(Boolean), [now + 23 * HOUR]);
      assert.equal(paid.coins[1]?.promoted_until_ms, now + 23 * HOUR);
      assert.deepEqual(symbols((await trending("&promoted=1&window=1h")).coins)[1], "COLD");
      assert.deepEqual(await trending(""), organic, "a client that shows no Boosted mark never gets a paid coin");
      for (const own of ["&age=7d", "&tradable=1", "&min_participants=1", "&stage=graduated"]) {
        const chosen = await trending("&promoted=1" + own);
        assert.deepEqual(chosen, await trending(own), own);
      }
      assert.deepEqual(await trending("&promoted=1", 4), await trending("", 4), "a page too short for every paid spot has none");
      // Losing the table costs the spots, never Home.
      await admin.query("ALTER TABLE mission_control_promoted_coin RENAME TO promoted_away");
      assert.deepEqual(await trending("&promoted=1"), organic);
      await admin.query("ALTER TABLE promoted_away RENAME TO mission_control_promoted_coin");
    } finally {
      if (promotedRead === undefined) delete process.env.BLAST_PROMOTED_SPOTS_READ;
      else process.env.BLAST_PROMOTED_SPOTS_READ = promotedRead;
    }

    // Keyset pages over the mixed list, under both Trending orders: the same items as one page, none twice.
    for (const sort of ["relevant", "trending"]) {
      const whole = symbols((await ok<HomeCoinsPage>(await discover(`?sort=${sort}&presales=1&curve=1&limit=50`), "home-coins-page")).coins);
      const paged: string[] = [];
      let cursor: string | null = null;
      do {
        const page: HomeCoinsPage = await ok<HomeCoinsPage>(await discover(`?sort=${sort}&presales=1&curve=1&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`), "home-coins-page");
        paged.push(...symbols(page.coins));
        cursor = page.next_cursor;
      } while (cursor);
      assert.deepEqual(paged, whole, sort);
    }

    // Only Home's Trending: not without the flag, not on another order or the Graduated tab, not while trades are hidden.
    // Home's Trending (`sort=trending`) shows the same traded curves.
    assert.deepEqual(shownCurves(await ok<HomeCoinsPage>(await discover("?sort=trending&presales=1&curve=1&limit=50"), "home-coins-page")).sort(), ["HOT", "SOLD", "WARM"]);
    for (const query of ["?sort=relevant&limit=50", "?sort=trending&limit=50", "?sort=newest&presales=1&limit=50", "?sort=held&presales=1&limit=50", "?stage=graduated&sort=relevant&presales=1&limit=50"]) {
      assert.deepEqual(shownCurves(await ok<HomeCoinsPage>(await discover(query), "home-coins-page")), [], query);
    }
    assert.deepEqual(shownCurves(await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&limit=50", { trades: false }), "home-coins-page")), [], "trades hidden");
  }));

test("New: every coin launched in its age, newest first, live-curve dust kept; older, test-SUI and catalog coins stay off", { skip }, () =>
  withFixture(async ({ admin, discover, now }) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6),($2,'Test SUI','TSUI',9)", [QUOTE, CREATE_TEST_SUI_QUOTE_TYPE]);
    const curve = async (id: string, symbol: string, agoMs: number, { lifecycle = "live", quote = QUOTE, raised = "100000000", target = "999000000" }: { lifecycle?: string; quote?: string; raised?: string; target?: string } = {}) => {
      const coinType = coinOf(hex(id), symbol);
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,$2,$2,9)", [coinType, symbol]);
      // 100 of 999 USDC by default: a fresh curve, under the dust line.
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,$4,41000,$5,$7,$6)`, [`blast_curve:${hex(`${id}0`)}`, coinType, quote, lifecycle, now - agoMs, { graduation_target: target }, raised]);
      return coinType;
    };
    await curve("d01", "FRESH", 10 * MINUTE);
    await curve("d02", "MORNING", 5 * HOUR);
    await curve("d03", "MONDAY", 3 * DAY);
    await curve("d04", "WEEK2", 9 * DAY);
    await curve("d08", "STALE", 14 * DAY + MINUTE);
    await curve("d05", "TESTQ", 5 * MINUTE, { quote: CREATE_TEST_SUI_QUOTE_TYPE });
    // A curve that graduated counts from its curve's creation, through its launch vault; its 2,000 USDC target is over the dust line.
    const grad = await curve("d06", "GRAD", 6 * HOUR, { lifecycle: "migrated", raised: "2000000000", target: "2000000000" });
    // A graduated coin under the dust line stays off New: only a live curve is exempt.
    const tiny = await curve("d07", "TINY", 4 * HOUR, { lifecycle: "migrated" });
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0)`, [hex("d070"), tiny, `${hex("f")}::cetus::Venue`, QUOTE]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0)`, [hex("d060"), grad, `${hex("f")}::cetus::Venue`, QUOTE]);
    const symbolsOf = (page: HomeCoinsPage) => symbols(page.coins);
    // ORBIT migrated 2 days ago and CROWD 5; EMAN, AFTR and QUIET over a week ago.
    const week = await ok<HomeCoinsPage>(await discover("?stage=new&sort=newest&age=7d&curve=1&limit=50"), "home-coins-page");
    assert.deepEqual(symbolsOf(week), ["FRESH", "MORNING", "GRAD", "ORBIT", "MONDAY", "CROWD"]);
    assert.deepEqual(week.coins[0]?.curve, { lifecycle: "live", progress_bps: 1_001, quote_remaining: "899000000" });
    assert.deepEqual(symbolsOf(await ok<HomeCoinsPage>(await discover("?stage=new&sort=newest&age=24h&limit=50"), "home-coins-page")), ["FRESH", "MORNING", "GRAD"]);
    assert.deepEqual(symbolsOf(await ok<HomeCoinsPage>(await discover("?stage=new&sort=newest&age=1h&limit=50"), "home-coins-page")), ["FRESH"]);
    const twoWeeks = [...symbolsOf(week), "AFTR", "WEEK2", "EMAN"];
    for (const age of ["", "&age=14d"]) {
      const page = await ok<HomeCoinsPage>(await discover(`?stage=new&sort=newest&limit=50${age}`), "home-coins-page");
      assert.deepEqual(symbolsOf(page), twoWeeks);
    }
    // The other stages keep their own lists: no curve still filling, dust off.
    const all = await ok<HomeCoinsPage>(await discover("?sort=newest&limit=50"), "home-coins-page");
    assert.equal(symbols(all.coins).some((symbol) => ["FRESH", "MORNING", "MONDAY"].includes(symbol)), false);
  }));

test("App Home: a coin launched for an X account counts that account's earlier launches until a wallet claims it", { skip }, () =>
  withFixture(async ({ admin, replica, now }) => {
    const primary = autocommitReader(admin, "social");
    const subject = "4400000001";
    const other = "4400000002";
    // The account's launches, oldest first: EARLY graduated, MID and LATE wait, CLAIMED has its wallet.
    const launch = async (id: string, symbol: string, agoMs: number, xSubject: string | null, { lifecycle = "live", creator = null, recorded = true }: { lifecycle?: string; creator?: string | null; recorded?: boolean } = {}) => {
      const coinType = coinOf(hex(id), symbol);
      const poolKey = `blast_curve:${hex(`${id}0`)}`;
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,$4,41000,$5,'0',$6)`, [poolKey, coinType, QUOTE, lifecycle, now - agoMs, { graduation_target: "8000000000" }]);
      await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
        VALUES ($1,9,$2,$3,'{}',$4,41000,$5,1000000000000,0)`, [coinType, W.anon, creator, poolKey, now - agoMs]);
      await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, publication, coin_type, published_launch_id, published_at, creator_x_subject, creator_x_commitment)
        VALUES (gen_random_uuid(), $1, 1, '{}', '{}', $2, $5, CASE WHEN $5::text IS NOT NULL THEN now() END, $4, CASE WHEN $4::text IS NOT NULL THEN sha256(convert_to($3, 'UTF8')) END)`,
        [A.maya, coinType, hex(id), xSubject, recorded ? hex(id) : null]);
      return { coin_type: coinType, launch_id: hex(id) };
    };
    const early = await launch("f1", "EARLY", 5 * DAY, subject, { lifecycle: "migrated" });
    const mid = await launch("f2", "MID", 3 * DAY, subject);
    const late = await launch("f3", "LATE", 2 * DAY, subject);
    const claimed = await launch("f4", "CLAIMED", DAY, subject, { creator: W.mayaA });
    const alone = await launch("f5", "ALONE", DAY - HOUR, other);
    const plain = { coin_type: coinOf(hex("f6"), "PLAIN"), launch_id: null };
    const page = [mid, late, claimed, alone, plain];
    const rows = await readMadeForCounts({ replica, primary }, page) ?? [];
    const byType = new Map(rows.map((row) => [row.coin_type, row]));
    assert.deepEqual(byType.get(mid.coin_type), { coin_type: mid.coin_type, x_subject: subject, launches: 1, graduated: 1 }, "only launches before MID count");
    assert.deepEqual(byType.get(late.coin_type), { coin_type: late.coin_type, x_subject: subject, launches: 2, graduated: 1 });
    assert.deepEqual(byType.get(alone.coin_type), { coin_type: alone.coin_type, x_subject: other, launches: 0, graduated: 0 });
    assert.equal(byType.has(claimed.coin_type), false, "a claimed coin shows its wallet creator instead");
    assert.equal(byType.has(early.coin_type), false, "only the page's coins come back");
    assert.equal(rows.length, 3);
    // An account with more earlier launches than the read walks: the page's own coin still comes back.
    const busy = "4400000003";
    await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, publication, coin_type, published_launch_id, published_at, creator_x_subject, creator_x_commitment)
      SELECT gen_random_uuid(), $1, 1, '{}', '{}', '0x' || lpad('e' || n, 64, '0') || $2, '0x' || lpad('e' || n, 64, '0'), now() - interval '1 day' - n * interval '1 second', $3, sha256(convert_to('e' || n, 'UTF8'))
      FROM generate_series(1, 201) n`, [A.maya, "::coin::OLD", busy]);
    // Each earlier launch has a pool, so all 201 would count without the cap.
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      SELECT 'blast_curve:0x' || lpad('e' || n || '0', 64, '0'), 'blast_curve', '0x' || lpad('e' || n, 64, '0') || '::coin::OLD', $1, 'live', 41000, $2::bigint - n * 1000, '0', '{"graduation_target":"8000000000"}'
      FROM generate_series(1, 201) n`, [QUOTE, now - DAY]);
    await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      SELECT '0x' || lpad('e' || n, 64, '0') || '::coin::OLD', 9, $1, NULL, '{}', 'blast_curve:0x' || lpad('e' || n || '0', 64, '0'), 41000, $2::bigint - n * 1000, 1000000000000, 0
      FROM generate_series(1, 201) n`, [W.anon, now - DAY]);
    // Two page coins past the cap: the later one counts the earlier as well, yet still stops at the cap.
    const newer = await launch("f7", "NEWER", 2 * MINUTE, busy);
    const newest = await launch("f8", "NEWEST", MINUTE, busy);
    const busyRows = await readMadeForCounts({ replica, primary }, [newer, newest]) ?? [];
    assert.deepEqual(new Map(busyRows.map((row) => [row.coin_type, row])), new Map([newer, newest].map(({ coin_type }) => [coin_type, { coin_type, x_subject: busy, launches: 200, graduated: 0 }])), "a coin past the cap is still named; its count stops at the cap");
    assert.equal(await readMadeForCounts({ replica }, page), null, "without the primary, nobody can tell");
    // KEPT sends its fees to its launcher's own Blast account, not claimed yet: the launcher is its dev. MID's launcher is not MID's.
    const kept = await launch("f9", "KEPT", HOUR, null);
    await admin.query("UPDATE coins SET metadata=jsonb_build_object('dev',$1::text) WHERE coin_type=$2", [W.mayaA, claimed.coin_type]);
    // CUT was made for an account too, but its launch stopped before its draft was marked published: nobody is named.
    const cut = await launch("fa", "CUT", HOUR, subject, { recorded: false });
    const coins = [mid, claimed, kept, cut];
    const devs = await readAppHomeCreators({ replica }, coins.map(({ coin_type }) => coin_type));
    const madeFor = await readAppHomeMadeFor({ replica, primary }, coins);
    const devOf = ({ coin_type }: { coin_type: string }, known: typeof madeFor) => {
      const line = creatorLineOf(coin_type, devs, known);
      return line.creator === undefined ? "unknown" : line.creator?.address ?? "none";
    };
    // X lookups are off in tests, so MID has no line at all rather than a raw id.
    assert.deepEqual(coins.map((coin) => devOf(coin, madeFor)), ["none", W.mayaA, W.anon, "none"]);
    assert.deepEqual(coins.map((coin) => devOf(coin, null)), ["unknown", W.mayaA, "unknown", "unknown"], "without the account read, an unclaimed coin says nothing");

    // What the background pass keeps warm is what these two can show: accounts that coins still wait for, and public devs.
    const warmed = async () => (await readHomeXIds({ replica, primary })).filter((id) => [subject, other, busy, "x-maya"].includes(id));
    assert.deepEqual(await warmed(), [busy, other, "x-maya", subject], "the newest coin's account first, of either kind");
    // Maya launches MID and CUT for an account: until that account claims them, neither names Maya.
    await admin.query("UPDATE coins SET metadata = '{}' WHERE coin_type = $1", [claimed.coin_type]);
    await admin.query("UPDATE coins SET launcher = $1 WHERE coin_type = ANY($2)", [W.mayaA, [mid.coin_type, cut.coin_type]]);
    assert.deepEqual(await warmed(), [busy, other, subject]);
    await admin.query("UPDATE coins SET metadata = jsonb_build_object('dev', $1::text) WHERE coin_type = $2", [W.mayaA, claimed.coin_type]);
    await admin.query("UPDATE coins SET creator = $1 WHERE coin_type = $2", [W.anon, alone.coin_type]);
    await admin.query("UPDATE social_accounts SET hide_x = true WHERE account_id = $1", [A.maya]);
    assert.deepEqual(await warmed(), [busy, subject], "a claimed coin and a hidden X are left out");
  }));

test("App Home: Bonding is every curve at 50 % or more by fill, however many low curves trade; New the fullest under it, of any age; rows carry links and the latest trade", { skip }, () =>
  withFixture(async ({ admin, appHome, coins, now }) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6)", [QUOTE]);
    // Targets of 8,000 USDC: over the dust line.
    const curve = async (id: string, symbol: string, percent: number, agoMs: number, { lifecycle = "live", description = null, target = 8_000 }: { lifecycle?: string; description?: string | null; target?: number } = {}) => {
      const coinType = coinOf(hex(id), symbol);
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,description,decimals) VALUES ($1,$2,$2,$3,9)", [coinType, symbol, description]);
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,$4,41000,$5,$6,$7)`, [`blast_curve:${hex(`${id}0`)}`, coinType, QUOTE, lifecycle, now - agoMs, String(target * 10_000 * percent), { graduation_target: String(target * 1_000_000) }]);
      return coinType;
    };
    const trade = (coin_type: string, at: number, checkpoint: number) =>
      activity("trade_buy", W.anon, null, at, { checkpoint, coin_type, coin_amount: "1000000000", quote_amount: "5000000", usd_value: "5", venue: "blast_curve" });
    // 105 low curves (10 %), each traded in the last hour, newest LOW0.
    const low = await Promise.all(Array.from({ length: 105 }, (_, i) => curve(`a${i.toString(16).padStart(3, "0")}`, `LOW${i}`, 10, (i + 1) * MINUTE)));
    // Curves at 60 to 99 % that never traded in the window, and one ready to migrate whatever its reserve reads.
    const dormant = [99, 95, 90, 85, 80, 75, 70, 65, 60];
    const coinsByPercent = new Map<number, string>();
    for (const percent of dormant) {
      coinsByPercent.set(percent, await curve(`e${percent}`, `D${percent}`, percent, (percent === 95 || percent === 70 ? 3 : 2) * DAY, percent === 95 ? { description: 'Ninety-five || {"website":"https://d95.example/","twitter":"https://x.com/d95"}' } : {}));
    }
    await curve("e01", "READY", 1, 3 * DAY, { lifecycle: "migration_ready" });
    // More curves past the line than both lanes read together: they leave New its places. As many fuller ones with a target of a dollar: they take none.
    await Promise.all(Array.from({ length: 40 }, (_, i) => [
      curve(`c${i.toString(16).padStart(3, "0")}`, `MID${i}`, 55, 2 * DAY),
      curve(`d${i.toString(16).padStart(3, "0")}`, `TINY${i}`, 97, 2 * DAY, { target: 1 }),
    ]).flat());
    // D90's creator published its launch draft with links: read on the primary, the replica role cannot.
    await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at)
      VALUES (gen_random_uuid(), $1, 1, '{"site":"","x_handle":"d90team","telegram":"d90chat"}', $2, $3, now())`, [A.maya, coinsByPercent.get(90), hex("e900")]);
    // Maya launched GONE (graduated), then D95, then D99; priv (a private account) launched D80;
    // late launched D75 two days before going public, and a coin names its dev all the same.
    const launched = async (coinType: string, creator: string, poolKey: string, agoMs: number) => admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      VALUES ($1,9,$2,$2,'{}',$3,41000,$4,1000000000000,0)`, [coinType, creator, poolKey, now - agoMs]);
    const gone = coinOf(hex("e03"), "GONE");
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      VALUES ($1,'blast_curve',$2,$3,'migrated',41000,$4,'0',$5)`, [`blast_curve:${hex("e030")}`, gone, QUOTE, now - 5 * DAY, { graduation_target: "8000000000" }]);
    await launched(gone, W.mayaA, `blast_curve:${hex("e030")}`, 5 * DAY);
    await launched(coinsByPercent.get(95)!, W.mayaA, `blast_curve:${hex("e950")}`, 3 * DAY);
    await launched(coinsByPercent.get(99)!, W.mayaA, `blast_curve:${hex("e990")}`, 2 * DAY);
    await launched(coinsByPercent.get(80)!, W.priv, `blast_curve:${hex("e800")}`, 2 * DAY);
    await launched(coinsByPercent.get(75)!, W.late, `blast_curve:${hex("e750")}`, 2 * DAY);
    // priv launched D70 and passed its fee cap to Maya: she is its dev, and it is not one of her launches.
    await launched(coinsByPercent.get(70)!, W.priv, `blast_curve:${hex("e700")}`, 3 * DAY);
    await admin.query("UPDATE coins SET metadata=jsonb_build_object('dev',$1::text) WHERE coin_type=$2", [W.mayaA, coinsByPercent.get(70)]);
    // A curve at 45 % traded a minute ago: fill alone orders the column, so it trails every dormant curve.
    const traded = await curve("e45", "T45", 45, DAY);
    // Just launched and empty: the hundred curves above are all fuller, and New holds it all the same.
    await curve("e00", "FRESH", 0, MINUTE);
    // A month old, so no recent-launch list holds it, and the widest held: a filter must still find it first.
    const old = await curve("e04", "OLD44", 44, 30 * DAY);
    await seedChainRead(admin, {
      activity: [
        ...low.map((coin, i) => trade(coin, now - 10 * MINUTE, 49_000 + i)),
        trade(traded, now - MINUTE, 49_200),
        // Too small to be its last trade or a trader, still a sell in its buy and sell counts.
        activity("trade_sell", W.late, null, now - 2 * MINUTE, { checkpoint: 49_199, coin_type: traded, coin_amount: "1", quote_amount: "4000", usd_value: "0.004", venue: "blast_curve" }),
        // Sold somewhere other than its curve: the live tape does not count it, so its split does not either.
        activity("trade_sell", W.late, null, now - 3 * MINUTE, { checkpoint: 49_198, coin_type: traded, coin_amount: "1", quote_amount: "4000", usd_value: "0.004", venue: "other" }),
        // D99's latest trade is 3 hours old: outside the 1h window, still its last trade.
        trade(coinsByPercent.get(99)!, now - 3 * HOUR, 48_000),
      ],
    });
    // Trading minutes from nine days back: D95's four (one without a price), D90's 25 and 24 more without a price, and one each for D99, whose day
    // holds no price, and T45, whose day holds two.
    const pastFrom = Math.floor((now - 9 * DAY) / MINUTE) * MINUTE;
    await admin.query(`INSERT INTO blast_infra_fixture.candles_1m (pool_key, bucket_start, close) VALUES
      ($1, $4::bigint, 0.00002), ($1, $4::bigint + 60000, 0), ($1, $4::bigint + 7200000, 0.00003), ($1, $4::bigint + 86400000, 0.00004),
      ($2, $4::bigint, 0.00002), ($3, $4::bigint, 0.00002)`, [`blast_curve:${hex("e950")}`, `blast_curve:${hex("e990")}`, `blast_curve:${hex("e450")}`, pastFrom]);
    await admin.query("INSERT INTO blast_infra_fixture.candles_1m (pool_key, bucket_start, close) SELECT $1, $2::bigint + n * 60000, CASE WHEN n < 25 THEN 1 ELSE 0 END FROM generate_series(0, 48) n",
      [`blast_curve:${hex("e900")}`, pastFrom]);
    // On the half hours the day line keeps.
    const bucket = (ago: number) => Math.floor((now - ago) / (30 * MINUTE)) * 30 * MINUTE;
    await seedChainRead(admin, { price_history: [traded, coinOf(P.quiet, "QUIET")].flatMap((coin_type) => [2 * HOUR, HOUR].map((ago) => (
      { coin_type, resolution: "5m" as const, bucket_ms: bucket(ago), usd_price: "0.00001", as_of_ms: bucket(ago), source: "pool" as const }))) });
    const orbit = coinOf(P.orbit, "ORBIT");
    // This match is outside the unfiltered 100. Filtering after either preview would lose it.
    await launched(low[104]!, W.anon, `blast_curve:${hex("a0680")}`, 105 * MINUTE);
    await seedChainRead(admin, {
      prices: [{ coin_type: low[104]!, usd_price: "1", as_of_ms: now, source: "pool" }],
      coin_holder_history: [
        { coin_type: traded, checkpoint: 49_500, timestamp_ms: now - 5 * MINUTE, holders: 0 },
        { coin_type: traded, checkpoint: 49_501, timestamp_ms: now - 4 * MINUTE, holders: 6 },
        { coin_type: traded, checkpoint: 49_502, timestamp_ms: now - MINUTE, holders: 5 },
        { coin_type: traded, checkpoint: 99_999, timestamp_ms: now, holders: 42 },
        { coin_type: orbit, checkpoint: 49_502, timestamp_ms: now - MINUTE, holders: 41 },
        { coin_type: low[0]!, checkpoint: 49_502, timestamp_ms: now - MINUTE, holders: 1 },
        { coin_type: low[104]!, checkpoint: 49_503, timestamp_ms: now - MINUTE, holders: 250 },
        { coin_type: old, checkpoint: 49_503, timestamp_ms: now - MINUTE, holders: 431 },
        { coin_type: coinsByPercent.get(75)!, checkpoint: 49_503, timestamp_ms: now - MINUTE, holders: 60 },
      ],
    });
    const response = await appHome("?window=1h");
    const page = appHomeSchema.parse(await ok<AppHome>(response, "app-home"));
    assert.equal(page.window, "1h");
    const symbolsOf = (column: keyof AppHome["columns"]) => page.columns[column].map((coin) => coin.symbol);
    assert.deepEqual(symbolsOf("graduating"), ["READY", ...dormant.map((percent) => `D${percent}`), ...Array.from({ length: 10 }, (_, i) => `MID${i}`)]);
    assert.deepEqual(page.columns.graduating.map((coin) => coin.progress_bps), [10_000, ...dormant.map((percent) => percent * 100), ...Array(10).fill(5_500)]);
    assert.deepEqual(symbolsOf("new"), ["HALO", "T45", "OLD44", ...Array.from({ length: APP_HOME_COLUMN_ROWS - 4 }, (_, i) => `LOW${i}`), "FRESH"], "the open presale first, even at 0.17 %, then fullest first, and the newest launch however empty");
    assert.deepEqual(page.columns.new.filter((coin) => coin.allowlisted !== undefined).map((coin) => [coin.symbol, coin.allowlisted]), [["HALO", true]], "a presale without a wallet cap has an allowlist, and only a presale says so");
    assert.ok(page.columns.graduated.length > 0 && page.columns.graduated.every((coin) => coin.lifecycle === "migrated"), "Graduated holds migrated coins only");
    const row = (symbol: string) => [...page.columns.new, ...page.columns.graduating].find((coin) => coin.symbol === symbol)!;
    assert.deepEqual(row("D95").links, { x: "https://x.com/d95", telegram: null, website: "https://d95.example/" });
    assert.deepEqual(row("D90").links, { x: "https://x.com/d90team", telegram: "https://t.me/d90chat", website: null });
    assert.deepEqual(row("D85").links, { x: null, telegram: null, website: null });
    // The creator line: the public member behind the wallet and the wallet's earlier launches; X counts are not read here.
    assert.deepEqual(row("D99").creator, { address: W.mayaA, callsign: "maya", x_handle: "maya", avatar_url: null, x_followers: null, launches: 2, graduated: 1 });
    assert.deepEqual(row("D95").creator, { address: W.mayaA, callsign: "maya", x_handle: "maya", avatar_url: null, x_followers: null, launches: 1, graduated: 1 }, "only launches before this coin count");
    assert.deepEqual(row("D80").creator, { address: W.priv, callsign: null, x_handle: null, avatar_url: null, x_followers: null, launches: 1, graduated: 0 }, "a private member's wallet is not named, and D70 stays its launch");
    assert.deepEqual(row("D75").creator, { address: W.late, callsign: "late", x_handle: "late", avatar_url: null, x_followers: null, launches: 0, graduated: 0 }, "a dev who went public after the launch is named");
    assert.deepEqual(row("D70").creator, row("D95").creator, "a coin names the fee cap's owner now, with the coins that wallet launched itself: D99 does not count D70");
    assert.equal(row("D85").creator, null, "no indexed creator");
    const xIds = async () => (await admin.query<{ account_id: string }>(X_IDS_SQL, [[A.maya]])).rowCount;
    assert.equal(await xIds(), 1);
    await admin.query("UPDATE social_accounts SET hide_x = true WHERE account_id = $1", [A.maya]);
    const { creators } = await readAppHomeCreators({ replica: autocommitReader(admin, "social") }, [row("D99").coin_type]);
    assert.deepEqual(creators.get(row("D99").coin_type), { ...row("D99").creator, x_handle: null }, "a creator who hides their X keeps the callsign and launches");
    assert.equal(await xIds(), 0, "and no follower count is looked up for it");
    await admin.query("UPDATE social_accounts SET hide_x = false WHERE account_id = $1", [A.maya]);
    assert.ok(page.columns.graduating.every((coin) => coin.pro_traders === undefined || coin.pro_traders === 0), "no pro trader holds a fixture curve");
    assert.equal(row("D99").last_trade_ms, now - 3 * HOUR, "the coin's latest trade, not the window's");
    assert.equal(row("D90").last_trade_ms, null);
    assert.equal(row("T45").last_trade_ms, now - MINUTE);
    assert.equal(row("LOW0").last_trade_ms, now - 10 * MINUTE);
    // Where the day has no line to draw, the row brings its last trading minutes, in its quote coin.
    assert.deepEqual(row("D95").past_line, { from_ms: pastFrom, to_ms: pastFrom + DAY, closes_bps: [5_000, 7_500, 10_000] });
    assert.deepEqual(row("D90").past_line, { from_ms: pastFrom + MINUTE, to_ms: pastFrom + 48 * MINUTE, closes_bps: Array(24).fill(10_000) }, "the newest 24 minutes with a price, dated by the newest of all");
    assert.deepEqual(row("D99").past_line, { from_ms: pastFrom, to_ms: pastFrom, closes_bps: [10_000] }, "it traded today, but its day holds no price");
    assert.deepEqual([row("T45").spark.length, row("T45").past_line], [2, undefined], "it traded today and its day has a line");
    assert.equal(row("D85").past_line, undefined, "nobody ever traded it");
    // Trending's rows, read by id: the same line, only for a client that asks, never from the other's cached answer.
    // QUIET last traded 30 hours ago; someone claimed it ten minutes ago, which is no trade.
    await seedChainRead(admin, { activity: [activity("presale_claim", W.anon, QUIET, now - 10 * MINUTE, { checkpoint: 49_300, coin_amount: "1000000000" })] });
    const quietAt = Math.floor((now - 30 * HOUR) / MINUTE) * MINUTE;
    await admin.query("INSERT INTO blast_infra_fixture.candles_1m (pool_key, bucket_start, close) VALUES ($1, $2, 0.5)", [`cetus:${hex("9001")}`, quietAt]);
    const lines = async (flag: string) => {
      const ids = [coinsByPercent.get(95)!, coinsByPercent.get(85)!, traded, P.quiet].map((coin) => `presale=${encodeURIComponent(coin)}`).join("&");
      return (await ok<HomeCoinsByIds>(await coins(`?${ids}&window=1h${flag}`), "home-coins-page")).coins.map((coin) => coin.past_line);
    };
    assert.deepEqual(await lines(""), [undefined, undefined, undefined, undefined]);
    const claimed = { from_ms: quietAt, to_ms: quietAt, closes_bps: [10_000] };
    assert.deepEqual(await lines("&past_line=1"), [row("D95").past_line, undefined, undefined, claimed], "quiet, never traded, traded a minute ago, only claimed");
    // A coin on its curve brings its buys and sells to a page that asks for the split; a graduated one has `dex_swaps`.
    const split = appHomeSchema.parse(await ok<AppHome>(await appHome("?window=1h&dex_swaps=1&dex_sides=1"), "app-home"));
    const splitOf = (symbol: string) => [...split.columns.new, ...split.columns.graduating].find((coin) => coin.symbol === symbol)?.curve_trades;
    assert.deepEqual([splitOf("T45"), splitOf("D85")], [{ buys: 1, sells: 1 }, undefined]);
    assert.ok(split.columns.graduated.every((coin) => coin.curve_trades === undefined));
    assert.ok(Object.values(page.columns).flat().every((coin) => coin.curve_trades === undefined), "nobody asked");
    // Every window reads; a window off the list is refused.
    assert.ok(Object.values(page.columns).flat().every((coin) => coin.activity.window === "1h"), "each row's activity is the page's window");
    for (const window of ["5m", "6h", "24h"]) {
      const other = appHomeSchema.parse(await ok<AppHome>(await appHome(`?window=${window}`), "app-home"));
      assert.equal(other.window, window);
      assert.ok(Object.values(other.columns).flat().every((coin) => coin.activity.window === window), `${window} rows carry ${window} activity`);
    }
    assert.equal((await appHome("?window=7d")).status, 400);

    const read = async (suffix: string) => appHomeSchema.parse(await ok<AppHome>(await appHome(`?window=24h&dex_swaps=1${suffix}`), "app-home"));
    const withHistory = await read("&live_metrics=1");
    const launchRows = Object.values(withHistory.columns).flat();
    const counts = (symbol: string) => launchRows.find((coin) => coin.symbol === symbol)?.holder_baseline_5m;
    const at = { market_checkpoint: withHistory.as_of!.checkpoint, as_of_ms: now };
    assert.deepEqual(counts("T45"), { ...at, holders: 5, holders_at_start: 0, valid_until_ms: now + MINUTE });
    assert.equal(launchRows.find((coin) => coin.symbol === "T45")?.holders, 5, "a future checkpoint cannot override history");
    assert.deepEqual(counts("ORBIT"), { ...at, holders: 41, holders_at_start: 42, valid_until_ms: now + 4 * MINUTE });
    const money = (symbol: string) => launchRows.find((coin) => coin.symbol === symbol)?.curve_liquidity;
    assert.deepEqual([money("T45"), money("LOW0"), money("ORBIT")], [{ usd: "3600.00" }, { usd: "800.00" }, undefined], "a filling curve brings the money in it, a graduated coin its pool's");
    const last = (rows: AppHome, symbol: string) => Object.values(rows.columns).flat().find((coin) => coin.symbol === symbol);
    assert.deepEqual(last(withHistory, "T45")?.last_trade, { side: "buy", usd: "5.00", at_ms: now - MINUTE }, "not the smaller sale before it");
    const hidden = appHomeSchema.parse(await ok<AppHome>(await appHome("?window=24h", { trades: false }), "app-home"));
    assert.ok(Object.values(hidden.columns).flat().every((coin) => coin.last_trade === undefined), "with trading hidden no row tells of a trade");
    const observed = (symbol: string) => launchRows.find((coin) => coin.symbol === symbol)?.holder_observation;
    assert.deepEqual(observed("LOW0"), { ...at, holders: 1 });
    assert.deepEqual(observed("LOW1"), { ...at, holders: null });
    const combined = await read("&live_metrics=1&new_min_cap=1000");
    assert.deepEqual(combined.columns.new.map((coin) => coin.symbol), ["LOW104"]);
    assert.deepEqual(combined.columns.new[0]?.holder_observation, { ...at, holders: 250 });
    assert.deepEqual(combined.columns.graduated, withHistory.columns.graduated);
    // A filter every coin passes takes the other path (all curves, not the fullest of each lane): the same board.
    assert.deepEqual((await read("&live_metrics=1&graduating_progress_bps=0")).columns, withHistory.columns);
    // Every lane picks from all its coins: any age, any place in the ordinary lists, by the count the row shows.
    const lane = async (column: keyof AppHome["columns"], filter: string) =>
      (await read(`&live_metrics=1&${column}_${filter}`)).columns[column].map((coin) => coin.symbol);
    assert.deepEqual(await lane("new", "min_holders=25"), ["OLD44", "LOW104"]);
    assert.deepEqual(await lane("new", "min_holders=251"), ["OLD44"]);
    assert.deepEqual(await lane("new", "min_holders=6"), ["OLD44", "LOW104"], "T45 shows 5: its 42 is not committed yet");
    assert.deepEqual((await lane("new", "min_holders=5")).slice(0, 2), ["T45", "OLD44"]);
    assert.deepEqual((await lane("new", "age_minutes=3")).filter((symbol) => symbol !== "HALO"), ["LOW0", "LOW1", "LOW2", "FRESH"]);
    assert.deepEqual(await lane("graduating", "min_holders=60"), ["D75"]);
    assert.deepEqual(await lane("graduating", "progress_bps=9000"), ["READY", "D99", "D95", "D90"]);
    assert.deepEqual(await lane("graduated", "min_holders=41"), ["ORBIT"]);
    assert.deepEqual(await lane("graduated", "min_holders=42"), []);
    // The money the rows show: LOW0 $800 and T45 $3,600 on their curves, a graduated coin's pool.
    assert.ok(!(await lane("new", "min_liquidity=3600.01")).includes("T45"));
    assert.deepEqual((await lane("new", "min_liquidity=3600&new_max_liquidity=3600")), ["T45"]);
    const pooled = withHistory.columns.graduated.filter((coin) => coin.pool_liquidity);
    assert.deepEqual((await lane("graduated", "min_liquidity=0")).toSorted(), pooled.map((coin) => coin.symbol).toSorted());
    const orbitCap = withHistory.columns.graduated.find((coin) => coin.symbol === "ORBIT")?.market_cap_usd;
    assert.ok(orbitCap, "the sale's terms value ORBIT");
    assert.ok((await lane("graduated", `min_cap=${orbitCap}&graduated_max_cap=${orbitCap}`)).includes("ORBIT"));
    assert.equal((await read("&new_min_cap=1000.01")).columns.new.length, 0);
    const filtered = await read("&new_min_cap=1000");
    assert.deepEqual(filtered.columns.new.map((coin) => coin.symbol), ["LOW104"]);
    assert.equal(filtered.columns.new[0]?.holder_observation, undefined);
    const legacy = await read("");
    assert.equal(legacy.columns.new.length, APP_HOME_COLUMN_ROWS);
    assert.ok(Object.values(legacy.columns).flat().every((coin) => !coin.holder_observation && !coin.holder_baseline_5m && !coin.volume_5m));
  }, { cached: true }));

test("the app Home reads one whole list, and the plain one only when that fails", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance, forget }) => {
    // Every list reads its own clock first: the curves', then the whole list's.
    let clocks = 0;
    let failing = 0;
    const read = appHomeInstance(() => ({
      async read(...args) {
        if (args[0].includes("AS has_dex_volume") && ++clocks === failing) throw new Error("fixture clock failure");
        return replica.read(...args);
      },
    }));
    const board = async (query: string) => {
      const response = await read(query);
      assert.equal(response.status, 200);
      return appHomeSchema.parse(await response.json()).columns;
    };
    const whole = await board("?window=24h");
    assert.equal(clocks, 2);
    assert.ok(whole.graduated.length > 0);
    assert.ok([...whole.new, ...whole.graduating].some((coin) => coin.symbol === "HALO"), "an open presale is in its lane");

    // Other keys in the fleet's tier, and nothing held in this process: the board is built again.
    forget();
    clocks = 0;
    failing = 2;
    const without = await board("?window=6h");
    assert.equal(clocks, 3);
    failing = 0;
    forget();
    const again = await board("?window=6h&live_metrics=1");
    assert.deepEqual(without.graduated.map((coin) => coin.coin_type), again.graduated.map((coin) => coin.coin_type), "Graduated has the plain list's coins");
    assert.ok([...without.new, ...without.graduating].every((coin) => coin.symbol !== "HALO"));

    forget();
    clocks = 0;
    failing = 1;
    assert.ok((await read("?window=1h")).status >= 500);
    assert.equal(clocks, 2, "a build that failed reads no other list");
  }, { cached: true }));

test("App Home bounds cold filtered builds across thresholds while shared and ordinary reads stay available", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance, forget }) => {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let queued: Promise<readonly Response[]> | undefined;
    let hold = false;
    let fail = false;
    const read = appHomeInstance(() => {
      if (fail) throw new Error("fixture build failure");
      if (!hold) return replica;
      hold = false;
      return {
        async read(...args) {
          entered.resolve();
          await resume.promise;
          return replica.read(...args);
        },
      };
    });
    const filtered = (cap: string) => `?window=24h&new_min_cap=${cap}`;
    assert.equal((await read(filtered("10"))).status, 200);
    hold = true;
    const running = read(filtered("20"));
    try {
      await Promise.race([entered.promise, running.then(() => assert.fail("the cold load never reached the replica"))]);
      // Block only assembly, not the shared bases other requests need. Now exercise a fleet-only hit.
      forget();
      // Eight wait for the slot; the one past them is told to retry, and the first in line builds once it frees.
      const waiting = Array.from({ length: 9 }, (_, index) => read(`${filtered(String(30 + index))}&live_metrics=1`));
      const busy = await Promise.race(waiting);
      assert.equal(busy.status, 503);
      assert.match(busy.headers.get("cache-control") ?? "", /no-store/);
      queued = Promise.all(waiting);
      assert.equal((await read(filtered("10.00"))).status, 200, "a shared hit does not need a slot");
      assert.equal((await read("?window=24h")).status, 200, "ordinary Home never takes a filtered slot");
    } finally {
      resume.resolve();
      await Promise.all([running, queued]);
    }
    assert.equal((await running).status, 200);
    const statuses = (await queued!).map((response) => response.status);
    assert.ok(statuses.includes(200) && statuses.every((status) => status === 200 || status === 503), `a queued build runs once the slot frees: ${statuses.join()}`);
    fail = true;
    assert.ok((await read(filtered("40"))).status >= 500);
    fail = false;
    assert.equal((await read(filtered("40"))).status, 200, "a failed build frees its slot and does not poison the key");
    assert.equal((await read(`${filtered(String(30 + statuses.indexOf(503)))}&live_metrics=1`)).status, 200, "the rejected request is retryable");
  }, { cached: true }));

test("filters that wait together share one build, and each board is the one it gets alone", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance, forget }) => {
    let reads = 0;
    let gate: PromiseWithResolvers<void> | undefined;
    const read = appHomeInstance(() => ({
      async read(...args) {
        reads += 1;
        await gate?.promise;
        return replica.read(...args);
      },
    }), 4);
    const filters = ["new_min_holders=5", "graduating_min_holders=60", "graduated_trade_seconds=3600", "graduated_trade_seconds=86400&new_min_cap=1000"];
    const board = async (filter: string, metrics = "") => {
      const response = await read(`?window=24h&dex_swaps=1${metrics}&${filter}`);
      assert.equal(response.status, 200);
      return appHomeSchema.parse(await response.json()).columns;
    };
    await board("new_verified=1");
    reads = 0;
    const alone = [];
    for (const filter of filters) alone.push(await board(filter));
    const apart = reads;
    // Nothing held in this process, and other keys in the fleet's tier, so every board is built again.
    forget();
    await board("new_verified=1", "&live_metrics=1");
    // One build hangs on its rows while the four come, so all of them wait for the next.
    reads = 0;
    const opened = gate = Promise.withResolvers<void>();
    const running = board("graduating_verified=1", "&live_metrics=1");
    while (reads === 0) await sleep(10);
    const answers = Promise.all(filters.map((filter) => board(filter, "&live_metrics=1")));
    await sleep(2_000);
    gate = undefined;
    opened.resolve();
    const together = await answers;
    await running;
    assert.ok(reads < apart * 0.7, `${reads} reads for the running build and one for all four, ${apart} apart`);
    // `live_metrics` reads these itself; everything else in a row is the same with and without it.
    const observed = ["holders", "holders_as_of_ms", "holder_baseline_5m", "holder_observation", "pool_liquidity", "curve_liquidity", "volume_5m"];
    const lanes = (columns: AppHome["columns"]) => Object.values(columns).map((coins) =>
      coins.map((coin) => Object.fromEntries(Object.entries(coin).filter(([name]) => !observed.includes(name)))));
    assert.deepEqual(together.map(lanes), alone.map(lanes));
  }, { cached: true }));

test("filtered boards stay inside the builds' turns and hold two at most, so an ordinary board answers while a filter's reads hang", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance }) => {
    let gate: PromiseWithResolvers<void> | undefined;
    let held = 0;
    const read = appHomeInstance(() => ({
      async read(...args) {
        if (gate) {
          held += 1;
          await gate.promise;
        }
        return replica.read(...args);
      },
    }), 3);
    /** The answer to `query`, whose reads hang until the gate opens: once `count` reads hang, and no more join them. */
    const hang = async (query: string, count: number) => {
      const answer = read(query);
      while (held < count) await sleep(10);
      await sleep(300);
      assert.equal(held, count, `${query}: its other reads wait without a turn`);
      return { answer };
    };
    assert.equal((await read("?window=24h&live_metrics=1")).status, 200);
    // The first filter hangs on the curves every filter shares, beside an ordinary board that hangs too: 3 turns for both.
    let opened = gate = Promise.withResolvers<void>();
    const curves = await hang("?window=24h&live_metrics=1&graduated_verified=1", 1);
    const cold = await hang("?window=24h", 3);
    gate = undefined;
    opened.resolve();
    for (const { answer } of [curves, cold]) assert.equal((await answer).status, 200);
    // The next has the curves and hangs on its rows alone.
    held = 0;
    opened = gate = Promise.withResolvers<void>();
    const rows = await hang("?window=24h&live_metrics=1&new_verified=1", 2);
    gate = undefined;
    try {
      assert.equal((await read("?window=1h&live_metrics=1")).status, 200);
    } finally {
      opened.resolve();
    }
    assert.equal((await rows.answer).status, 200);
  }, { cached: true }));

test("a filter that finds nothing cached leaves an ordinary board a turn too", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance }) => {
    const gate = Promise.withResolvers<void>();
    let held = 0;
    let hanging = true;
    const read = appHomeInstance(() => ({
      async read(...args) {
        if (hanging) {
          held += 1;
          await gate.promise;
        }
        return replica.read(...args);
      },
    }), 3);
    const filter = read("?window=24h&live_metrics=1&new_verified=1");
    try {
      for (let tries = 0; held < 2 && tries < 500; tries += 1) await sleep(10);
      await sleep(300);
      hanging = false;
      assert.equal(held, 2, "its bases, curves and rows hold two turns between them");
      assert.equal((await read("?window=1h&live_metrics=1")).status, 200);
    } finally {
      gate.resolve();
    }
    assert.equal((await filter).status, 200);
  }, { cached: true }));

test("App Home answers a new filter from the last curves while their refresh is slow, and after it fails", { skip, timeout: 60_000 }, () => {
  let elapsed = 0;
  return withFixture(async ({ replica, appHomeInstance }) => {
    const slow = Promise.withResolvers<void>();
    let refreshing = false;
    let hold = false;
    const read = appHomeInstance(() => ({
      async read(sql, ...rest) {
        if (hold && sql.includes("lp.lifecycle='migration_ready' OR lp.graduation_target > 0")) {
          refreshing = true;
          await slow.promise;
          throw new Error("fixture curves failure");
        }
        return replica.read(sql, ...rest);
      },
    }));
    const holders = async (min: number) => {
      const response = await read(`?window=24h&live_metrics=1&new_min_holders=${min}`);
      assert.equal(response.status, 200);
      return appHomeSchema.parse(await response.json()).columns.new.length;
    };
    const first = await holders(1);
    hold = true;
    elapsed = 11_000;
    try {
      assert.ok(await holders(2) <= first);
      assert.ok(refreshing, "the curves refresh behind the answer");
    } finally {
      slow.resolve();
    }
    assert.ok(await holders(3) <= first);
  }, { cached: true, elapsedMs: () => elapsed });
});

test("the lanes publisher and the website read one build of the Launches board", { skip }, () =>
  withFixture(async ({ admin, appHome, publishedHome, now }) => {
    const orbit = coinOf(P.orbit, "ORBIT");
    const held = (checkpoint: number, holders: number) =>
      seedChainRead(admin, { coin_holder_history: [{ coin_type: orbit, checkpoint, timestamp_ms: now - MINUTE, holders }] });
    const holdersIn = (page: AppHome) => page.columns.graduated.find((coin) => coin.coin_type === orbit)?.holders;
    await held(49_502, 41);
    assert.equal(holdersIn(await publishedHome("24h")), 41);
    await held(49_503, 40);
    // The publisher follows the site's trade switch, as the site's own route does.
    const visit = await appHome("?window=24h&dex_swaps=1&dex_sides=1&live_metrics=1", { trades: isTradingVisible() });
    assert.equal(holdersIn(await ok<AppHome>(visit, "app-home")), 41, "a second build would read 40");
  }, { cached: true }));

test("App Home brings each coin with a paid place beside its columns, even one no column reads, and none to a filtered read", { skip }, () =>
  withFixture(async ({ admin, appHome, publishedHome, now }) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6)", [QUOTE]);
    // 46 curves under half full. The board reads the 40 fullest of a lane, so the two emptiest are not among them: QUIET2 never traded, TRADED did today.
    const types = Array.from({ length: 46 }, (_, i) => coinOf(hex(`ab${i.toString(16).padStart(2, "0")}`), ["QUIET2", "TRADED"][i] ?? `FULL${i}`));
    const [quiet, traded] = types as [string, string];
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) SELECT coin, split_part(coin, '::', 3), split_part(coin, '::', 3), 9 FROM unnest($1::text[]) coin", [types]);
    await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      SELECT coin, 9, $2, $2, '{}', 'blast_curve:' || split_part(coin, '::', 1), 41000, $3, 1000000000000000000, 0 FROM unnest($1::text[]) coin`, [types, W.anon, now - 2 * DAY]);
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      SELECT 'blast_curve:' || split_part(coin, '::', 1), 'blast_curve', coin, $2, 'live', 41000, $3, 80000000 * n, '{"graduation_target":"8000000000"}' FROM unnest($1::text[]) WITH ORDINALITY each (coin, n)`,
    [types, QUOTE, now - 2 * DAY]);
    await seedChainRead(admin, {
      prices: [quiet, traded].map((coin_type) => ({ coin_type, usd_price: "0.000005", as_of_ms: now - MINUTE, source: "pool" as const })),
      activity: [activity("trade_buy", W.anon, null, now - 10 * MINUTE, { checkpoint: 49_990, coin_type: traded, coin_amount: "1000000000", quote_amount: "50000000", usd_value: "50", venue: "blast_curve" })],
    });
    const board = async (suffix = "") => appHomeSchema.parse(await ok<AppHome>(await appHome(`?window=24h&dex_swaps=1&dex_sides=1&live_metrics=1${suffix}`), "app-home"));
    const promotedRead = process.env.BLAST_PROMOTED_SPOTS_READ;
    try {
      process.env.BLAST_PROMOTED_SPOTS_READ = "1";
      const unpaid = await board();
      assert.equal(unpaid.promoted, undefined);
      for (const [key, paidAgo] of [[P.orbit, HOUR], [quiet, 2 * HOUR], [traded, 3 * HOUR]] as const) {
        await admin.query(`INSERT INTO mission_control_promoted_coin (coin_key,buyer_address,amount_mist,price_version,hours,state,digest,started_at,ends_at)
          VALUES ($1,$2,25000000000,'2026-12-11',24,'paid',$3,to_timestamp($4/1000.0),to_timestamp($5/1000.0))`, [key, W.anon, `8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb${paidAgo / HOUR}`, now - paidAgo, now - paidAgo + DAY]);
      }
      const paid = await board();
      assert.deepEqual(paid.columns, unpaid.columns, "a client that shows no Boosted mark sees the places coins earned");
      // Each is the row its column shows, the two curves' from a filter only they pass. The earliest payer is first.
      const { columns: found, promoted: none } = await board("&new_min_cap=1");
      assert.deepEqual(found.new.map((coin) => [coin.symbol, coin.curve_trades]), [["TRADED", { buys: 1, sells: 0 }], ["QUIET2", undefined]]);
      const orbit = paid.columns.graduated.find((coin) => coin.symbol === "ORBIT")!;
      assert.deepEqual(paid.promoted, [...found.new, orbit].map((coin, i) => ({ ...coin, promoted_until_ms: now + (21 + i) * HOUR })));
      assert.equal(none, undefined, "a trader who filters gets an order of their own");
      assert.deepEqual((await publishedHome("24h")).promoted?.map((coin) => coin.symbol), ["TRADED", "QUIET2", "ORBIT"], "the live lanes carry their numbers");
      delete process.env.BLAST_PROMOTED_SPOTS_READ;
      assert.equal((await board()).promoted, undefined, "the read is off");
    } finally {
      if (promotedRead === undefined) delete process.env.BLAST_PROMOTED_SPOTS_READ;
      else process.env.BLAST_PROMOTED_SPOTS_READ = promotedRead;
    }
  }));

test("App Home builds of every window together send no more replica reads at once than their limit", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance }) => {
    const peakOf = async (buildReads?: number) => {
      const seen = { active: 0, peak: 0 };
      const read = appHomeInstance(() => ({
        async read(...args) {
          seen.active += 1;
          seen.peak = Math.max(seen.peak, seen.active);
          try {
            return await replica.read(...args);
          } finally {
            seen.active -= 1;
          }
        },
      }), buildReads);
      const pages = await Promise.all(HOME_WINDOWS.map((window) => read(`?window=${window}`)));
      assert.deepEqual(pages.map((page) => page.status), HOME_WINDOWS.map(() => 200));
      return seen.peak;
    };
    assert.equal(await peakOf(2), 2);
    assert.ok(await peakOf() > 2, "without a limit the windows send more at once");
  }));

test("one build on a slow database waits for its own reads, one after another, and still answers", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance }) => {
    let reads = 0;
    const read = appHomeInstance(() => ({
      async read(...args) {
        reads += 1;
        await sleep(450);
        return replica.read(...args);
      },
    }), 1);
    assert.equal((await read("?window=24h&live_metrics=1")).status, 200);
    assert.ok(reads * 450 > 5_000, `${reads} reads: together longer than a read waits for a free turn`);
  }));

test("a filter's build with one turn waits out one slow read of its own", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ replica, appHomeInstance }) => {
    let slow = 0;
    const read = appHomeInstance(() => ({
      async read(...args) {
        if (slow === 0 && args[0].includes("ranked.latest_kind")) {
          slow += 1;
          await sleep(5_200);
        }
        return replica.read(...args);
      },
    }), 1);
    assert.equal((await read("?window=24h&new_min_cap=1")).status, 200);
    assert.equal(slow, 1);
  }));

test("a visitor's read gets a connection while builds of every window wait on the database", { skip, timeout: 60_000 }, () =>
  withFixture(async ({ admin, replicaPool, appHomeInstance }) => {
    const pool = createPool(replicaPool.options.connectionString!, { max: 3, connectionTimeoutMillis: 2_000 });
    const lock = await admin.connect();
    try {
      const database = autocommitReader(pool, "social");
      const read = appHomeInstance(() => database, 2);
      await lock.query("BEGIN");
      await lock.query("LOCK TABLE blast_infra_fixture.activity IN ACCESS EXCLUSIVE MODE");
      const builds = Promise.all(HOME_WINDOWS.map((window) => read(`?window=${window}`)));
      const blocked = () => admin.query<{ count: number }>("SELECT count(*)::int AS count FROM pg_locks WHERE NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
      while ((await blocked()).rows[0]!.count < 2) await sleep(10);
      assert.deepEqual((await database.read("SELECT 1 AS up")).rows, [{ up: 1 }]);
      await lock.query("COMMIT");
      assert.deepEqual((await builds).map((page) => page.status), HOME_WINDOWS.map(() => 200));
    } finally {
      await lock.query("ROLLBACK").catch(() => {});
      lock.release();
      await pool.end();
    }
  }));

test("Recorded high uses the exact coin's historical USD caps and discloses gaps", { skip }, () =>
  withFixture(async ({ admin, coins, now }) => {
    const orbit = coinOf(P.orbit, "ORBIT");
    const path = `?presale=${P.orbit}&mobile_market=1&live_metrics=1`;
    const read = async (tail = "&recorded_high=1") => (await ok<HomeCoinsByIds>(await coins(path + tail), "home-coins-page")).coins[0]?.recorded_high;
    assert.equal(await read(), undefined);
    await admin.query("UPDATE blast_infra_fixture.activity SET market_cap_usd = CASE WHEN coin_type = $1 THEN 45000.5 ELSE 999999 END WHERE kind = 'trade_sell'", [orbit]);
    const high = await read();
    assert.deepEqual(high, { usd: "45000.5", at_ms: now - 9 * MINUTE, all_stamped: false });
    assert.equal(await read(""), undefined);
    assert.equal(await read("&recorded_high=1&presale=" + P.eman), undefined);
    await admin.query("UPDATE blast_infra_fixture.activity SET market_cap_usd = 20000 WHERE coin_type = $1 AND kind = 'trade_buy'", [orbit]);
    await admin.query("UPDATE blast_infra_fixture.prices SET usd_price = 17 WHERE coin_type = $1", [QUOTE]);
    // A row a buy's balances left, without a price of its own, is no trade and no gap.
    await admin.query(`INSERT INTO blast_infra_fixture.activity (checkpoint, tx_slot, event_slot, part, timestamp_ms, digest, kind, product, actor, tx_sender, coin_type, quote_type, quote_amount, coin_amount, venue)
      SELECT checkpoint, tx_slot, 4294967295, 1, timestamp_ms, digest, 'trade_sell', product, actor, tx_sender, coin_type, quote_type, quote_amount, coin_amount, 'other'
      FROM blast_infra_fixture.activity WHERE coin_type = $1 AND kind = 'trade_buy' ORDER BY timestamp_ms LIMIT 1`, [orbit]);
    assert.deepEqual(await read(), { ...high, all_stamped: true });
    await admin.query("DELETE FROM blast_infra_fixture.activity WHERE event_slot = 4294967295");
    await admin.query("UPDATE blast_infra_fixture.activity SET market_cap_usd = 999999, checkpoint = checkpoint + 900000 WHERE coin_type = $1 AND kind = 'trade_sell'", [orbit]);
    assert.equal((await read())?.usd, "20000");
    // The full page is still a complete history. One extra row makes its high ambiguous.
    const fillTo = async (rows: number) => admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,quote_type,quote_amount,coin_amount,market_cap_usd)
      SELECT 1,100000+n,0,0,$2,'older-'||n,'trade_buy','market',$3,$3,$1,$4,1,1,500
      FROM generate_series((SELECT count(*) FROM blast_infra_fixture.activity WHERE coin_type=$1 AND timestamp_ms <= $5) + 1, $6::bigint) n`,
    [orbit, now - 60 * DAY, hex("a11"), QUOTE, now, rows]);
    await fillTo(10_000);
    assert.equal((await read())?.usd, "20000");
    await fillTo(10_001);
    assert.equal(await read(), undefined);
  }));

test("Home live metrics value the standalone JOEY vault by exact coin type", { skip }, () =>
  withFixture(async ({ admin, coins, discover, now }) => {
    const joey = "0xbcd73dc8d774982c2da4e07cd1c6803ec29e128821d1ade9e9a7ce4975b44944::joey::JOEY";
    const bcat = "0x2d540c00977909b5481b33d014cd6c5b683015cdfa0b2ed19efe20f8b803b46c::bcat::BCAT";
    await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
      VALUES ($1,'Sui','SUI',9), ($2,'JOEY','JOEY',9), ($3,'BCAT','BCAT',6)`, [SUI, joey, bcat]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0), ($5,'launch',$5,$6,$7,'bluefin',$5,$4,40000,0)`,
    [hex("c001"), joey, `${hex("c")}::cetus::Venue`, SUI, hex("b001"), bcat, `${hex("b")}::bluefin::Venue`]);

    await seedChainRead(admin, { prices: [{ coin_type: joey, usd_price: "0.01", as_of_ms: now - 10_000, source: "pool" }] });
    const reservesAt = now - MINUTE;
    await admin.query(`INSERT INTO blast_infra_fixture.pool_reserves
      (coin_type, quote_type, presale_id, pool_id, venue, coin_reserve, quote_reserve, checkpoint, timestamp_ms)
      VALUES ($1, $2, $3, $3, 'cetus', '100000000000', '2000000000', 49990, $4)`,
    [joey, SUI, hex("c001"), reservesAt]);
    const path = `?presale=${encodeURIComponent(joey)}&mobile_market=1&live_metrics=1`;
    const read = async () => (await ok<HomeCoinsByIds>(await coins(path), "home-coins-page")).coins[0];
    const row = await read();
    assert.equal(row?.presale_id, null);
    assert.deepEqual(row?.pool_liquidity, { chain: "sui", pool_key: `cetus:${hex("c001")}`, usd: "8", reserves_as_of_ms: reservesAt });
    await admin.query("UPDATE blast_infra_fixture.pool_reserves SET checkpoint = 999999 WHERE coin_type = $1", [joey]);
    assert.equal((await read())?.pool_liquidity, undefined);
    // Trending's shared base may be older than a pool's only reserve row: a coin that just traded keeps its figure.
    const listed = async (query: string) => (await ok<HomeCoinsPage>(await discover(query), "home-coins-page")).coins.find((coin) => coin.coin_type === joey);
    assert.equal((await listed("?limit=50&mobile_market=1&live_metrics=1"))?.pool_liquidity?.usd, "8");
    assert.ok(!("pool_liquidity" in (await listed("?limit=50&mobile_market=1"))!), "only a read that asks gets it");
  }));

test("Home live metrics value only the selected indexed DEX pool", { skip }, () =>
  withFixture(async ({ admin, appHome, coins, now }) => {
    const orbit = coinOf(P.orbit, "ORBIT");
    const eman = coinOf(P.eman, "EMAN");
    const reservesAt = now - MINUTE;
    await admin.query(`INSERT INTO blast_infra_fixture.pool_reserves
      (coin_type, quote_type, presale_id, pool_id, venue, coin_reserve, quote_reserve, checkpoint, timestamp_ms)
      VALUES ($1, $2, $3, $4, 'cetus', '900000000000000', '45000000000', 49990, $5),
             ($6, $2, $7, $4, 'cetus', '900000000000000', '45000000000', 49990, $5)`,
    [orbit, QUOTE, P.orbit, hex("9001"), reservesAt, eman, P.eman]);
    const page = await ok<AppHome>(await appHome("?window=24h&live_metrics=1"), "app-home");
    const pool = { chain: "sui", pool_key: `cetus:${hex("9001")}`, usd: "90000", reserves_as_of_ms: reservesAt };
    assert.deepEqual(page.columns.graduated.find((row) => row.coin_type === orbit)?.pool_liquidity, pool);
    const path = `?presale=${P.orbit}&presale=${P.eman}&mobile_market=1`;
    const byId = async (extra: string) => ok<HomeCoinsByIds>(await coins(path + extra), "home-coins-page");
    assert.ok((await byId("")).coins.every((coin) => !("pool_liquidity" in coin)));
    const detail = await byId("&live_metrics=1");
    assert.deepEqual(detail.coins.find((coin) => coin.coin_type === orbit)?.pool_liquidity, pool);
    assert.equal(detail.coins.find((coin) => coin.coin_type === eman)?.pool_liquidity, undefined);
    assert.ok((await byId("")).coins.every((coin) => !("pool_liquidity" in coin)));
    const bluefin = page.columns.graduated.find((row) => row.coin_type === eman);
    assert.equal(bluefin?.venue, "bluefin");
    assert.equal(bluefin?.pool_liquidity, undefined);
    const legacy = await ok<AppHome>(await appHome("?window=24h"), "app-home");
    assert.ok(legacy.columns.graduated.every((row) => row.pool_liquidity === undefined));
  }, { cached: true }));

test("App Home: HOT marks the coins with attention in the last five minutes, not the big or busy ones", { skip }, () =>
  withFixture(async ({ admin, appHome, now }) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6)", [QUOTE]);
    // Curves at 10 % of an 8,000 USDC target, launched minutes ago: all five sit in New.
    const curve = async (id: string, symbol: string) => {
      const coinType = coinOf(hex(id), symbol);
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,$2,$2,9)", [coinType, symbol]);
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,$5,$6)`, [`blast_curve:${hex(`${id}0`)}`, coinType, QUOTE, now - 30 * MINUTE, String(800_000_000), { graduation_target: "8000000000" }]);
      return coinType;
    };
    const [flare, grind, wash, split, dust, blind, par, old] = await Promise.all(
      [["b101", "FLARE"], ["b102", "GRIND"], ["b103", "WASH"], ["b106", "SPLIT"], ["b104", "DUST"], ["b107", "BLIND"], ["b108", "PAR"], ["b105", "OLD"]]
        .map(([id, symbol]) => curve(id!, symbol!)));
    const wallet = (n: number) => hex(`dd${n.toString(16).padStart(2, "0")}`);
    let cp = 47_000;
    /** One trade on a curve in its own transaction; `tx` puts several rows in one, as a round trip is. */
    const at = (coin_type: string, kind: "trade_buy" | "trade_sell", actor: string, dollars: number, when: number,
      tx?: Readonly<{ checkpoint: number; slot: number }>, row: Partial<ChainActivityRow> = {}) => {
      const checkpoint = tx?.checkpoint ?? (cp += 1);
      return activity(kind, actor, null, when, {
        checkpoint, coin_type, digest: `Ht${checkpoint}`.padEnd(44, "7"), event_slot: tx?.slot ?? 0,
        quote_amount: String(Math.round(dollars * 1e6)), usd_value: dollars.toFixed(2), coin_amount: String(Math.round(dollars * 20) * 1e9),
        ...row,
      });
    };
    const recent = (index: number) => now - 2 * MINUTE + index * 1_000;
    // FLARE: four wallets, eight $50 buys, all in the last two minutes. $400, 1.6 trades a minute
    // against a baseline floored at 0.2, four buyers, two trades each — over every gate.
    const flares = Array.from({ length: 8 }, (_, i) => at(flare, "trade_buy", wallet(i % 4), 50, recent(i)));
    // GRIND: the same recent flurry, on a coin that has traded all hour. Its own pace is already
    // 68 trades an hour, so eight trades in five minutes is slower than usual: no flame.
    const grinds = [
      ...Array.from({ length: 8 }, (_, i) => at(grind, "trade_buy", wallet(i % 4), 50, recent(i))),
      ...Array.from({ length: 60 }, (_, i) => at(grind, "trade_buy", wallet(i % 4), 50, now - 55 * MINUTE + i * 45_000)),
    ];
    // WASH: four wallets, two atomic round trips each — buy and sell the same coin in one
    // transaction. Sixteen $50 trades that would clear every gate; every row is dropped.
    const washes = Array.from({ length: 8 }, (_, i) => {
      const tx = { checkpoint: (cp += 1), slot: 0 };
      return [at(wash, "trade_buy", wallet(i % 4), 50, recent(i), tx), at(wash, "trade_sell", wallet(i % 4), 50, recent(i), { ...tx, slot: 1 })];
    }).flat();
    // SPLIT: WASH's round trips with a 50-cent sell side. The pairing has to be found before the
    // $1 floor: find it after, and the floor drops the sell, leaving the $50 buy to count — four
    // buyers, eight trades and $400, which clears every gate on trades that cancel out.
    const splits = Array.from({ length: 8 }, (_, i) => {
      const tx = { checkpoint: (cp += 1), slot: 0 };
      return [at(split, "trade_buy", wallet(i % 4), 50, recent(i), tx), at(split, "trade_sell", wallet(i % 4), 0.5, recent(i), { ...tx, slot: 1 })];
    }).flat();
    // BLIND: three real $120 buys — enough dollars and buyers, but only three trades — and three
    // more quoted in something other than USDC with no recorded USD. `NOT tradeUnderUsdSql` keeps
    // such a row (an unknown amount is not "under" a dollar), so those three would carry the coin
    // over the six-trade gate and lift its pace on money nobody showed. Only proven dollars count,
    // so the three real buys stand alone and the trade gate refuses them.
    const blinds = [
      ...Array.from({ length: 3 }, (_, i) => at(blind, "trade_buy", wallet(50 + i), 120, recent(i))),
      ...Array.from({ length: 3 }, (_, i) =>
        at(blind, "trade_buy", wallet(53 + i), 120, recent(i + 3), undefined, { quote_type: "0x2::sui::SUI", usd_value: null })),
    ];
    // DUST: one real $400 buy, plus ten wallets' 50-cent buys. Counting those would make eleven
    // buyers and eleven trades; under the $1 floor only the real buy counts.
    const dusts = [
      at(dust, "trade_buy", wallet(20), 400, recent(0)),
      ...Array.from({ length: 10 }, (_, i) => at(dust, "trade_buy", wallet(30 + i), 0.5, recent(i + 1))),
    ];
    // PAR: three wallets, six $60 USDC buys whose `usd_value` the quote feed never stamped. The
    // size test prices USDC at par from its atoms, so these count; the sum has to read the same
    // measure or they would count as $0 and the dollar gate would refuse real money.
    const pars = Array.from({ length: 6 }, (_, i) => at(par, "trade_buy", wallet(60 + (i % 3)), 60, recent(i), undefined, { usd_value: null }));
    // OLD: the audit's worst case — one $40,000 buy, long enough ago to be outside the five minutes.
    const olds = [at(old, "trade_buy", wallet(40), 40_000, now - 40 * MINUTE)];
    await seedChainRead(admin, { activity: [...flares, ...grinds, ...washes, ...splits, ...dusts, ...blinds, ...pars, ...olds] });

    const page = appHomeSchema.parse(await ok<AppHome>(await appHome("?window=1h"), "app-home"));
    const hotOf = (symbol: string) => page.columns.new.find((coin) => coin.symbol === symbol)?.hot;
    const symbols = ["FLARE", "GRIND", "WASH", "SPLIT", "DUST", "BLIND", "PAR", "OLD"];
    // Every verdict in one assertion, so a regression names each case it breaks and not just the
    // first; an absent row reads as `undefined` and fails too.
    assert.deepEqual(Object.fromEntries(symbols.map((symbol) => [symbol, hotOf(symbol)])), {
      FLARE: true, // four buyers, $400 and eight trades in five minutes, well past its own pace
      GRIND: false, // the same flurry on a coin that trades this much all hour
      WASH: false, // every trade is a same-transaction round trip
      SPLIT: false, // a 50-cent sell still makes the $50 buy beside it a round trip
      DUST: false, // ten sub-dollar trades are not ten buyers
      BLIND: false, // three trades with no proven dollars do not make six trades
      PAR: true, // USDC priced at par, so an unstamped `usd_value` costs it nothing
      OLD: false, // $40,000 forty minutes ago is not attention now
    });
    // The flame is a claim about one coin, not a rank: two coins wear it here, and nothing in the
    // lane is hot that the verdicts above do not name.
    assert.equal(page.columns.new.filter((coin) => coin.hot).length, 2);
  }));

test("exact pool reads isolate a configured prerelease pair from discovery and list reads", { skip }, () => {
  const exact = exactPool();
  const type = exact?.coinType ?? (hex("ee51") + "::sample::SAMPLE");
  const encoded = encodeURIComponent(type);
  const known = trackedPoolCoins()[0]!.coinType;
  const atoms = (value: number) => String(BigInt(value) * 10n ** BigInt(exact?.decimals ?? 9));
  let supplyAvailable = true;
  let primaryActive = true;
  return withFixture(async ({ admin, coins, discover, holders, now }) => {
    await seedChainRead(admin, { prices: [{ coin_type: type, usd_price: "99", as_of_ms: now, source: "pool" }] });
    const page = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    assert.ok(!page.coins.some((coin) => coin.coin_type === type));
    const list = await ok<HomeCoinsByIds>(await coins(`?presale=${encoded}&presale=${encodeURIComponent(known)}`), "home-coins-page");
    assert.deepEqual(list.coins.map((row) => row.coin_type), [known]);
    const read = () => coins(`?presale=${encoded}&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1&curve=1&dex_swaps=1&dex_sides=1&dex_hour=1&live_metrics=1&trader_stats=1&top25=1`);
    const owners = () => holders(`?coin=${encoded}&limit=10`);
    const single = await ok<HomeCoinsByIds>(await read(), "home-coins-page");
    if (!exact) {
      assert.deepEqual(single.coins, []);
      assert.equal((await owners()).status, 404);
      return;
    }
    const [row] = single.coins;
    assert.equal(row?.coin_type, type);
    assert.equal(row.symbol, exact.symbol);
    assert.equal(row.venue, "cetus");
    assert.equal(row.holders, null);
    assert.equal(row.price_usd, "0.001");
    assert.equal(row.price_as_of_ms, now - MINUTE);
    assert.equal(row.tradable, true);
    assert.equal(row.live_inputs?.circulating_supply, atoms(15));
    assert.equal(row.mobile_market?.market_cap_usd, "0.02");
    await seedChainRead(admin, {
      coin_balances: [
        { coin_type: type, owner: W.anon, balance: atoms(3), updated_checkpoint: 45_000 },
        { coin_type: type, owner: exact.poolKey.split(":")[1]!, balance: atoms(9), updated_checkpoint: 45_000 },
      ],
    });
    const data = await ok<HomeHoldersPage>(await owners(), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(data.holders.map((h) => [h.balance, h.share_bps]), [[atoms(3), 2000]]);
    assert.equal(data.price_usd, row.price_usd);
    assert.equal(data.price_as_of_ms, row.price_as_of_ms);
    supplyAvailable = false;
    const missing = await ok<HomeCoinsByIds>(await read(), "home-coins-page");
    assert.equal(missing.coins[0]?.mobile_market?.market_cap_usd, null);
    primaryActive = false;
    const inactive = (await ok<HomeCoinsByIds>(await read(), "home-coins-page")).coins[0]!;
    assert.equal(inactive.price_usd, null);
    assert.equal(inactive.price_as_of_ms, null);
    assert.equal(inactive.fdv_usd, null);
    assert.equal(inactive.mobile_market?.market_cap_usd, null);
    assert.equal(inactive.tradable, false);
    const unpriced = await ok<HomeHoldersPage>(await owners(), "home-holders-page", "public, s-maxage=10");
    assert.equal(unpriced.price_usd, null);
    assert.equal(unpriced.holders[0]?.value_usd, null);
  }, { trackedPoolMarket: async (now) => primaryActive ? ({
    [type]: { price: { priceUsd: "0.001", asOfMs: now - MINUTE },
      ...(supplyAvailable && { totalSupplyAtoms: atoms(20), circulatingSupplyAtoms: atoms(15) }) },
  }) : {} });
});

test("preview markets use the cached primary mark against historical USD only on exact reads", { skip }, () => {
  const previews = marketPools().filter(coin => "preview" in coin && "symbol" in coin);
  const types = previews.length ? previews.map(coin => coin.coinType) : [hex("ee52") + "::preview::PREVIEW"];
  return withFixture(async ({ admin, coins, discover, now }) => {
    const at = now - DAY - MINUTE;
    await seedChainRead(admin, {
      price_history: types.map(coin_type => ({
        coin_type, resolution: "5m" as const, bucket_ms: Math.floor(at / (5 * MINUTE)) * 5 * MINUTE,
        usd_price: "0.002", as_of_ms: at, source: "pyth" as const,
      })),
    });
    const page = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    assert.ok(!page.coins.some(coin => types.includes(coin.coin_type)));
    for (const type of types) {
      const path = `?presale=${encodeURIComponent(type)}&mobile_market=1&live_inputs=1&rolling_change=1&holder_limit=1&by_coin=1&visibility=1`;
      const single = await ok<HomeCoinsByIds>(await coins(path), "home-coins-page");
      if (previews.length) {
        const row = single.coins[0]!;
        assert.equal(row.coin_type, type);
        assert.equal(row.price_usd, "0.001");
        assert.equal(row.change_24h_bps, -5000);
        assert.equal(row.change_24h_from_ms, undefined);
      } else {
        assert.deepEqual(single.missing, [type]);
      }
      const mixed = await ok<HomeCoinsByIds>(await coins(path + "&presale=" + P.orbit), "home-coins-page");
      assert.deepEqual(mixed.missing, [type]);
    }
  }, { cached: true, trackedPoolMarket: async now => Object.fromEntries(types.map(type =>
    [type, { price: { priceUsd: "0.001", asOfMs: now - MINUTE } }])) });
});
