import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { frozenClock } from "../../../../../core/test/fixtures/lib/web-security/frozen-clock.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { createRedisConnection } from "@blast/core/lib/redis.ts";
import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { seedChainRead, type ChainActivityRow, type ChainPresaleRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { advanceWatermark, seedTradeReceipts, urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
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
  type HomeWindow,
} from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { APP_HOME_COLUMNS, APP_HOME_COLUMN_ROWS, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoinMarket, HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";
import { SOCIAL_FEED_DELAYED_LAG_MS } from "@blast/core/modules/social/contracts/feed.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { homeLanesSnapshotKey, homeLanesSnapshotSchema } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { BLAST_V1_COINS, INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { HOUR_COUNT_STATEMENT_TIMEOUT_MS, readCoinFacts, readHomeDiscover, readHomeDiscoverBase, readTrendingSeeds, selectHomeDiscoverPage, type HomeDiscoverBase, type HomeReadContext } from "@blast/server/modules/social/home/coins.ts";
import { compareDecimal } from "@blast/core/modules/social/items/decimal.ts";
import { homeRankKind, homeRankSnapshotKey, homeRankSnapshotSchema } from "@blast/core/modules/social/contracts/home-rank.ts";
import { HOME_TRENDING_SEED_QUERY } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import { createHomeRankPublisher, devTrendingSeedKey, filteredRankKey } from "./rank-publisher.ts";
import { createHomeLanesPublisher, devHomeBoardKey } from "./lanes-publisher.ts";
import { boundedTransactionRead } from "./bounded-read.ts";
import { readAppHomeMadeFor, readMadeForCounts } from "./creator-facts.ts";
import { readDiscoverRankSource, readDiscoverShadow, encodeDiscoverShadow } from "./discover-shadow.ts";
import { HOME_CLOSEST_CURVES } from "@blast/server/modules/social/home/sources.ts";
import { promotedSpotsRead } from "@blast/server/config/runtime-config.ts";
import { createSocialHomeRoutes, type SocialHomeRouteDependencies } from "@blast/server/modules/social/home/route.ts";
import { BudgetLapsed, optionalSource } from "@blast/server/modules/social/optional-source.ts";
import type { TraderPortfolioRead } from "@blast/server/modules/social/home/traders.ts";
import { createHolderHealthHold, type HolderHealthHold } from "@blast/server/modules/social/home/trader-stats.ts";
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
  appHome(query?: string): Promise<Response>;
  readLaneSource(window: HomeWindow): Promise<AppHome>;
  coins(query: string, options?: Readonly<{ trades?: boolean }>): Promise<Response>;
  thread(query: string): Promise<Response>;
  market(query: string): Promise<Response>;
  holders(query: string): Promise<Response>;
  discussion(query: string): Promise<Response>;
  traders(query?: string, options?: Readonly<{ trades?: boolean }>): Promise<Response>;
  following(callsign: string | null, body: unknown, query?: string): Promise<Response>;
  ids: Readonly<{ mayaBuy1: string; leoSell: string; cyQuietBuy: string }>;
  discoverInstance(overrides: Partial<SocialHomeRouteDependencies>): Fixture["discover"];
  /** Empties this process's caches, as another API process starts: the fleet-wide tier stays. */
  forget(): void;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>, options: Readonly<{
  elapsedMs?: () => number;
  now?: number;
  cached?: boolean;
  trackedPoolMarket?: (now: number) => ReturnType<NonNullable<SocialHomeRouteDependencies["trackedPoolMarket"]>>;
  trackedPoolLaunches?: SocialHomeRouteDependencies["trackedPoolLaunches"];
  /** The process's holder health hold, as `runtime.ts` wires it for the route and the Trending seed. */
  holderHealth?: HolderHealthHold;
}> = {}): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const now = options.now ?? Date.now();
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
  await admin.query(`UPDATE watermarks
    SET checkpoint_hi_inclusive = CASE pipeline WHEN 'market' THEN $1::bigint ELSE $2::bigint END,
        timestamp_ms_hi_inclusive = $3
    WHERE pipeline IN ('market', 'presale')`, [marketCheckpoint, checkpoint, now]);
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
      `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, x_avatar_url, privacy, sharing_since, onboarded_at)
       VALUES ($1, $2, $3, $4, $5, $3, NULL, $6, $7, $8)`,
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
      limiter: new PostgresRateLimitEnforcer({ clock: frozenClock(), pool: webPool, subjectPepper: PEPPER }),
      accounts,
      primary: () => webPool,
    });
    // The traders' P&L reads the profile's ledger on the primary with every linked wallet's indexed trades.
    const readNow = () => now + (options.elapsedMs?.() ?? 0);
    const caches = options.cached ? {
      discover: createReadCache<HomeCoinsPage>(10_000, 64, readNow),
      discoverBase: createReadCache<HomeDiscoverBase>(10_000, 6, readNow),
      coins: createReadCache<HomeCoinsByIds>(10_000, 64, readNow),
      portfolios: createReadCache<ReadonlyMap<string, TraderPortfolioRead>>(10_000, 64, readNow),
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
    const common = { boundedRead, database: () => replica, ledgerDatabase: () => autocommitReader(webPool, "social"), wallets: accounts, config: reader.getSocialConfig, now: readNow, terms, caches: options.holderHealth ? { ...caches, holderHealth: options.holderHealth } : caches, shared, trackedPoolMarket: trackedPoolMarket && (() => trackedPoolMarket(now)), trackedPoolLaunches };
    const all = createSocialHomeRoutes({ ...common, kit: kitWith(true) });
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
      appHome: (query = "") => all.APP_HOME(get(`/api/app/home${query}`), testClient()),
      readLaneSource: all.readAppHome,
      discoverInstance: (overrides) => discoverWith(
        createSocialHomeRoutes({ ...common, ...overrides, kit: kitWith(true) }),
        createSocialHomeRoutes({ ...common, ...overrides, kit: kitWith(false) }),
      ),
      coins: (query, options = {}) => (options.trades === false ? hidden : all).COINS(get(`/api/social/home/coins${query}`), testClient()),
      thread: (query) => all.ACTIVITY(get(`/api/social/home/activity${query}`), testClient()),
      market: (query) => all.MARKET(get(`/api/social/home/market${query}`), testClient()),
      holders: (query) => all.HOLDERS(get(`/api/social/home/holders${query}`), testClient()),
      discussion: (query) => all.DISCUSSION(get(`/api/social/home/discussion${query}`), testClient()),
      traders: (query = "", options = {}) => (options.trades === false ? hidden : all).TRADERS(get(`/api/social/home/traders${query}`), testClient()),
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
const TRACKED = [...INDEXED_POOL_COINS].sort((a, b) => a.coinType.localeCompare(b.coinType));
const TRACKED_SYMBOLS: readonly string[] = TRACKED.map((coin) => coin.symbol);
// The fixture's own coins, in the default order, ahead of the idle tracked pools.
const FIXTURE_SYMBOLS = ["CROWD", "ORBIT", "EMAN", "AFTR", "QUIET"];
// The first default-size page of a list.
const firstPage = (list: readonly string[]) => list.slice(0, HOME_PAGE_DEFAULT);

test("live Launches preserves the 24h board order and expires stale source data", { skip }, async () => {
  const url = process.env.BLAST_TEST_REDIS_URL;
  assert.ok(url && new URL(url).hostname === "127.0.0.1");
  const redis = createRedisConnection(url, "quota");
  const namespace = `lanes-fixture:${randomUUID()}`;
  try {
    await withFixture(async ({ readLaneSource }) => {
      const read = await readLaneSource("24h");
      const key = homeLanesSnapshotKey(namespace);
      const boardKey = devHomeBoardKey(namespace);
      const windows: string[] = [];
      let source = read;
      let wall = read.clock_ms;
      const publisher = createHomeLanesPublisher({
        redis, namespace, visible: () => true, now: () => wall,
        publishDevBoard: true,
        read: async (window) => {
          windows.push(window);
          return source;
        },
      });
      try {
        assert.equal(await publisher.tick(), "published");
        assert.deepEqual(windows, ["24h"]);
        const wire = await redis.execute(["GET", key]);
        assert.equal(typeof wire, "string");
        const snapshot = homeLanesSnapshotSchema.parse(JSON.parse(String(wire)));
        const board = await redis.execute(["GET", boardKey]);
        assert.deepEqual(appHomeSchema.parse(JSON.parse(String(board))), appHomeSchema.parse(read));
        assert.equal(snapshot.clock_ms, read.clock_ms);
        assert.ok(Object.values(read.columns).some((lane) => lane.length > 0));
        const orbit = snapshot.lanes.graduated.coins.find((coin) => coin.sym === "ORBIT");
        assert.deepEqual([orbit?.s.h, orbit?.s.ht, orbit?.s.hk], [42, read.as_of.timestamp_ms, read.as_of.checkpoint]);
        for (const column of APP_HOME_COLUMNS) {
          const lane = snapshot.lanes[column];
          assert.deepEqual(lane.order, {
            "5m": [], "1h": [], "6h": [], "24h": lane.coins.map(({ i }) => i),
          });
          assert.deepEqual(
            lane.coins.map(({ coin, s }) => [coin, s.w]),
            read.columns[column].map((row) => [row.coin_type, { "24h": [row.volume_usd, null] }]),
          );
        }
        const originalTtl = Number(await redis.execute(["PTTL", key]));
        assert.ok(originalTtl > 0);
        const boardTtl = Number(await redis.execute(["PTTL", boardKey]));
        assert.ok(boardTtl > 0);

        source = { ...read, as_of: { ...read.as_of, checkpoint: read.as_of.checkpoint - 1 } };
        assert.equal(await publisher.tick(), "regressed");
        assert.ok(Number(await redis.execute(["PTTL", key])) <= originalTtl);
        assert.equal(await redis.execute(["GET", boardKey]), board);
        assert.ok(Number(await redis.execute(["PTTL", boardKey])) <= boardTtl);

        source = read;
        wall = read.as_of.timestamp_ms + SOCIAL_FEED_DELAYED_LAG_MS + 1;
        assert.equal(await publisher.tick(), "delayed");
        assert.equal(await redis.execute(["GET", key]), wire);
        assert.equal(await redis.execute(["GET", boardKey]), board);
        assert.ok(Number(await redis.execute(["PTTL", key])) <= originalTtl);
        assert.ok(Number(await redis.execute(["PTTL", boardKey])) <= boardTtl);
      } finally {
        await publisher.stop();
      }
    });
  } finally {
    await redis.close();
  }
});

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
      let includeSeed = true;
      const readDay = () => withTransaction(replicaPool, async (tx) => {
        const db = tx.forModule("social");
        const context = { nowMs: now, terms, hiddenKinds: [], includePresales: true, includeDexVolume: true };
        const query = HOME_TRENDING_SEED_QUERY;
        const base = await readHomeDiscoverBase(db, query.window, query.stage, context);
        const rank = await readDiscoverRankSource(db, context, 1, query.window, { sharedBase: base, seedTrending: includeSeed, includeFiltered: true });
        if (!includeSeed) return rank;
        return { ...rank, ...await readTrendingSeeds(db, query, context, base) };
      }, { isolationLevel: "REPEATABLE READ" });
      const dayPublisher = createHomeRankPublisher({ redis, namespace, window: "24h", visible: () => true, read: readDay });
      try {
        assert.equal(await dayPublisher.tick(), "published");
        const day = homeRankSnapshotSchema.parse(JSON.parse(String(await redis.execute(["GET", homeRankSnapshotKey(namespace, "24h")]))));
        assert.equal(day.kind, "home_trending_24h");
        assert.ok(day.rows.length > 0);
        const seedKey = devTrendingSeedKey(namespace);
        const seed = homeCoinsPageReadSchema.parse(JSON.parse(String(await redis.execute(["GET", seedKey]))));
        assert.deepEqual(seed.coins.slice(0, day.rows.length).map((coin) => coin.coin_type), day.rows.map((row) => row.coin_type));
        assert.equal(seed.total, day.total);
        assert.equal(seed.clock_ms, day.clock_ms);
        const filteredKey = filteredRankKey(namespace);
        const filteredSeedKey = devTrendingSeedKey(namespace, true, true);
        const filtered = homeRankSnapshotSchema.parse(JSON.parse(String(await redis.execute(["GET", filteredKey]))));
        const firstSeed = homeCoinsPageReadSchema.parse(JSON.parse(String(await redis.execute(["GET", filteredSeedKey]))));
        assert.deepEqual(firstSeed.coins.slice(0, HOME_PAGE_DEFAULT).map((coin) => coin.presale_id ?? coin.coin_type), keysOf(filtered.rows));
        assert.equal(firstSeed.total, filtered.total);
        assert.equal(firstSeed.clock_ms, filtered.clock_ms);
        assert.equal(new Set([seedKey, devTrendingSeedKey(namespace, true), filteredSeedKey, devTrendingSeedKey(namespace, false, true)]).size, 4);
        await redis.execute(["PEXPIRE", filteredSeedKey, "5000"]);
        await redis.execute(["PEXPIRE", seedKey, "5000"]);
        includeSeed = false;
        assert.equal(await dayPublisher.tick(), "unchanged");
        assert.ok(Number(await redis.execute(["PTTL", seedKey])) <= 5_000, "a pass without page details does not renew the seed");
        assert.ok(Number(await redis.execute(["PTTL", filteredSeedKey])) <= 5_000);
        await redis.execute(["DEL", filteredKey]);
        assert.equal(await dayPublisher.tick(), "published");
        const restored = homeRankSnapshotSchema.parse(JSON.parse(String(await redis.execute(["GET", filteredKey]))));
        assert.equal(restored.revision, filtered.revision + 1);
        assert.deepEqual(homeRankSnapshotSchema.parse(JSON.parse(String(await redis.execute(["GET", homeRankSnapshotKey(namespace, "24h")])))), day);
        includeSeed = true;
        assert.equal(await dayPublisher.tick(), "unchanged");
        assert.ok(Number(await redis.execute(["PTTL", filteredSeedKey])) > 5_000);
        assert.ok(Number(await redis.execute(["PTTL", seedKey])) > 5_000, "a fresh page can replace the seed while ranks stay quiet");
        assert.equal(await redis.execute(["GET", key]), null, "24h publication does not overwrite the 1h cache");
      } finally {
        await dayPublisher.stop();
      }
      // The hour and ordinary runtime readers have no filtered companion.
      // Neither a quiet renewal nor a failed pass may extend a paid seat.
      assert.ok(initial.rows[1]);
      for (const window of ["1h", "24h"] as const) {
        const scope = namespace + ":paid:" + window;
        let wall = now;
        let failed = false;
        const rows = initial.rows.map((row, i) => i === 1 ? { ...row, promoted_until_ms: now + 5_000 } : row);
        const snapshot = { ...initial, kind: homeRankKind(window), rows };
        const solo = createHomeRankPublisher({ redis, namespace: scope, window, visible: () => true, now: () => wall,
          read: async () => {
            if (failed) throw new Error("source failed");
            return { snapshot, asOf };
          },
        });
        const remaining = async () => Number(await redis.execute(["PTTL", homeRankSnapshotKey(scope, window)]));
        try {
          assert.equal(await solo.tick(), "published");
          const originalTtl = await remaining();
          assert.ok(originalTtl > 0 && originalTtl <= 5_000, window);
          wall += 4_000;
          assert.equal(await solo.tick(), "unchanged");
          const renewedTtl = await remaining();
          assert.ok(renewedTtl > 0 && renewedTtl <= 1_000, window);
          failed = true;
          await assert.rejects(solo.tick(), /source failed/);
          assert.ok(await remaining() <= renewedTtl, window);
          failed = false;
          wall += 1_000;
          assert.equal(await solo.tick(), "delayed");
          assert.ok(await remaining() <= renewedTtl, window);
        } finally {
          await solo.stop();
        }
      }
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

      let restartedSource = { ...next, rows: initial.rows };
      const restarted = createHomeRankPublisher({ redis, namespace, visible: () => true, read: async () => ({ snapshot: restartedSource, asOf }) });
      try {
        assert.equal(await restarted.tick(), "published");
        const final = await latest();
        assert.equal(final.revision, recovered.revision + 1);
        const bucket = Math.floor(now / 20_000) * 20_000;
        const sample = (usd: string, offset: number, asOfMs: number) => {
          const marketCheckpoint = next.market_checkpoint + offset;
          restartedSource = {
            ...next, market_checkpoint: marketCheckpoint,
            rows: initial.rows.map((row, i) => i === 0
              ? { ...row, volume_5m: { usd, usd_complete: true, market_checkpoint: marketCheckpoint, as_of_ms: asOfMs } } : row),
          };
          return restarted.tick();
        };
        assert.ok(final.rows[0]);
        assert.equal(await sample("0", 1, bucket), "published");
        assert.equal(await sample("0", 2, bucket + 1), "unchanged");
        assert.equal(await sample("4", 3, bucket + 2), "published");
        assert.equal(await sample("4", 4, bucket + 3), "unchanged");
        assert.equal(await sample("4", 5, bucket + 20_000), "published", "a visible amount is renewed before it expires");
        assert.equal(await sample("0", 6, bucket + 20_001), "published", "zero clears the visible amount");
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

test("public Trending 1h ranks and counts only eligible quote types before filling its first page", { skip }, () =>
  withFixture(async ({ admin, now, replicaPool, discoverInstance }) => {
    async function compare() {
      return withTransaction(replicaPool, async tx => {
        const db = tx.forModule("social");
        const page = await discoverInstance({ database: () => db, now: () => now })(withHomeDiscoverDetails("?window=1h&sort=trending&presales=1"));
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

test("Discover 1h shadow matches a full HTTP read as an off-page market enters and its last trade expires", { skip }, async (t) =>
  withFixture(async ({ admin, now, replicaPool, discoverInstance }) => {
    const path = withHomeDiscoverDetails("?window=1h&sort=trending&presales=1");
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
    await admin.query("UPDATE public.watermarks SET timestamp_ms_hi_inclusive=$1", [now + HOUR]);
    const before = await compare(3, now + HOUR - 1);
    assert.ok(before.shadow.rows.some(row => row.coin_type === entrant.coin_type && row.activity_events > 0));
    const third = await compare(4, now + HOUR);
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
      shared: createPublicReadCache(connection, namespace, PEPPER, { expireFromReadStart: true }),
      caches: {
        discover: createReadCache(10_000, 64, readNow),
        discoverBase: createReadCache(10_000, 12, readNow),
      },
    });
    const [first, second] = connections.map(api);
    const uncached = discoverInstance({ database: () => db, now: readNow });
    const flags = "mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1&curve=1&recent_buys=2&ranked=1";
    // The facts queries each pair costs. Trending's volume order (`sort=trending`) shares the relevance order's
    // base, so right after it the same window costs none.
    const cases = [
      ["stage=all&sort=relevant&presales=1", true, 1],
      ["stage=all&sort=trending&presales=1", true, 0],
      ["stage=almost&sort=progress", true, 1],
      ["stage=new&sort=newest", true, 1],
      ["stage=all&sort=held", false, 1],
    ] as const;
    for (const window of ["1h", "24h"]) {
      for (const [query, trades, facts] of cases) {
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
        assert.equal(reads - before, facts, `${facts} facts queries across both instances for ${path}`);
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
    // The pinned fixture clock puts this observation in the next five-minute bucket.
    const afterHourStart = hourStart + 1;
    const bucket = Math.floor(hourStart / (5 * MINUTE)) * (5 * MINUTE);
    const afterHourStartBucket = Math.floor(afterHourStart / (5 * MINUTE)) * (5 * MINUTE);
    await seedChainRead(admin, {
      price_history: [
        { coin_type: orbitType, resolution: "5m", bucket_ms: bucket - 5 * MINUTE, usd_price: "0.10", as_of_ms: bucket - MINUTE, source: "pool" },
        { coin_type: orbitType, resolution: "5m", bucket_ms: afterHourStartBucket, usd_price: "0.20", as_of_ms: afterHourStart, source: "pool" },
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
  }, { cached: true, now: Math.floor(Date.now() / (5 * MINUTE)) * (5 * MINUTE) - 1 }));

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
    assert.ok(dayWithCounts.coins.every((coin) => coin.dex_swaps_1h === undefined), "a tab that did not ask keeps its strict shape");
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
    const hourWithCounts = await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_hour=1&limit=2&window=1h"), "home-coins-page");
    assert.ok(hourWithCounts.coins.every((coin) => coin.dex_swaps_1h === undefined), "an hour read has its own count");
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
    // Read by id with the same flags (the Following filter's rows), a coin carries the figures of its Trending row.
    const byIds = await ok<HomeCoinsByIds>(await coins(`?${stats.coins.map((coin) => `presale=${encodeURIComponent(coin.presale_id ?? coin.coin_type)}`).join("&")}&dex_swaps=1&dex_sides=1&trader_stats=1`), "home-coins-page");
    assert.deepEqual(byIds.coins.map((coin) => [coin.symbol, coin.dex_swaps, coin.trader_stats]), stats.coins.map((coin) => [coin.symbol, coin.dex_swaps, coin.trader_stats]));
    assert.deepEqual((await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&limit=2"), "home-coins-page")).coins.map((coin) => coin.dex_swaps),
      [expectedCount(1), expectedCount(3)], "an old client keeps the original response shape");
    const legacyLanes = await ok<AppHome>(await appHome("?window=24h"), "app-home");
    assert.ok(Object.values(legacyLanes.columns).flat().every((coin) => coin.dex_swaps === undefined));
    const lanes = await ok<AppHome>(await appHome("?window=24h&dex_swaps=1"), "app-home");
    const migratedOrbit = lanes.columns.graduated.find((coin) => coin.symbol === "ORBIT");
    assert.deepEqual(migratedOrbit?.dex_swaps, expectedCount(2), "legacy app Home readers still get the original count");
    const lanesWithSides = await ok<AppHome>(await appHome("?window=24h&dex_swaps=1&dex_sides=1"), "app-home");
    assert.deepEqual(lanesWithSides.columns.graduated.find((coin) => coin.symbol === "ORBIT")?.dex_swaps,
      { ...expectedCount(2), sides: { buys: 1, sells: 1 } }, "migrated rows carry their verified split in Launches");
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
    const hourRank = await withTransaction(replicaPool, tx => readDiscoverShadow(tx.forModule("social"), { nowMs: now, hiddenKinds: [], terms }, 1, "1h"), { isolationLevel: "REPEATABLE READ" });
    assert.equal(hourRank.rows.find((row) => row.coin_type === joey)?.trades, 4);
    // A curve buy joins the split as well as the count, so buys + sells still equal the total.
    const orbitType = coinOf(P.orbit, "ORBIT");
    const sidedHour = async () => (await ok<HomeCoinsPage>(await discover("?sort=trending&dex_swaps=1&dex_sides=1&window=1h&limit=50"), "home-coins-page"))
      .coins.find((coin) => coin.coin_type === orbitType)?.dex_swaps;
    const beforeCurve = await sidedHour();
    assert.ok(beforeCurve?.sides && beforeCurve.count !== null, "ORBIT's hour is covered and fully sided");
    await admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,quote_type,quote_amount,coin_amount,usd_value,venue)
      VALUES ($1,9004,4294967295,0,$2,'orbit-curve','trade_buy','market',$4,$4,$3,$5,1,1,'1','blast_curve')`,
    [marketCheckpoint, now, orbitType, hex("a11"), SUI]);
    assert.deepEqual(await sidedHour(), {
      ...beforeCurve, count: beforeCurve.count + 1, sides: { buys: beforeCurve.sides.buys + 1, sells: beforeCurve.sides.sells },
    });
    await admin.query("DELETE FROM blast_infra_fixture.activity WHERE digest = 'orbit-curve'");
    const recentRank = () => withTransaction(replicaPool, tx => readDiscoverShadow(tx.forModule("social"), {
      nowMs: now, hiddenKinds: [], terms, includeRecentVolume: true,
    }, 1, "24h"), { isolationLevel: "REPEATABLE READ" });
    const recent = await recentRank();
    assert.deepEqual(recent.rows.find((row) => row.coin_type === joey)?.volume_5m, {
      usd: "1.543878733", usd_complete: false, market_checkpoint: marketCheckpoint, as_of_ms: now,
    });
    assert.deepEqual(recent.rows.find((row) => row.coin_type === bcat)?.volume_5m, {
      usd: "0", usd_complete: true, market_checkpoint: marketCheckpoint, as_of_ms: now,
    });
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_coverage SET started_at_ms = $1", [now - 2 * MINUTE]);
    const restartedVolume = await recentRank();
    assert.deepEqual(restartedVolume.rows.find((row) => row.symbol === "ORBIT")?.volume_5m, {
      usd: "0.011", usd_complete: false, market_checkpoint: marketCheckpoint, as_of_ms: now,
    });
    assert.deepEqual(restartedVolume.rows.find((row) => row.coin_type === bcat)?.volume_5m, {
      usd: null, usd_complete: false, market_checkpoint: marketCheckpoint, as_of_ms: now,
    });
    const orbit = coinOf(P.orbit, "ORBIT");
    await admin.query("UPDATE blast_infra_fixture.presales SET sale_token = $1 WHERE presale_id = $2", [orbit, P.halo]);
    const redisUrl = process.env.BLAST_TEST_REDIS_URL;
    assert.ok(redisUrl && new URL(redisUrl).hostname === "127.0.0.1");
    const redis = createRedisConnection(redisUrl, "quota");
    const namespace = `rank-volume-fixture:${randomUUID()}`;
    const seedQuery = HOME_TRENDING_SEED_QUERY;
    const publisher = createHomeRankPublisher({ redis, namespace, window: seedQuery.window, visible: () => true,
      read: () => withTransaction(replicaPool, async (tx) => {
        const db = tx.forModule("social");
        const context = { nowMs: now, terms, hiddenKinds: [], includePresales: true, includeRecentVolume: true, includeDexVolume: true };
        const base = await readHomeDiscoverBase(db, seedQuery.window, seedQuery.stage, context);
        const source = await readDiscoverRankSource(db, context, 1, seedQuery.window, { sharedBase: base, seedTrending: true });
        const trendingSeed = await readHomeDiscover(db, seedQuery, context, async () => base);
        return { ...source, trendingSeed };
      }, { isolationLevel: "REPEATABLE READ" }),
    });
    try {
      assert.equal(await publisher.tick(), "published");
      const readSeed = async (withVolume: boolean) =>
        homeCoinsPageReadSchema.parse(JSON.parse(String(await redis.execute(["GET", devTrendingSeedKey(namespace, withVolume)]))));
      const legacy = await readSeed(false);
      const seed = await readSeed(true);
      const rank = homeRankSnapshotSchema.parse(JSON.parse(String(await redis.execute(["GET", homeRankSnapshotKey(namespace, seedQuery.window)]))));
      assert.deepEqual(legacy.coins.map((coin) => coin.presale_id ?? coin.coin_type), seed.coins.map((coin) => coin.presale_id ?? coin.coin_type));
      assert.ok(legacy.coins.every((coin) => !("volume_5m" in coin)));
      const seededCoins = new Map(seed.coins.map((coin) => [coin.presale_id ?? coin.coin_type, coin]));
      for (const row of rank.rows) {
        const seeded = seededCoins.get(row.key);
        assert.ok(seeded);
        assert.deepEqual(seeded.volume_5m, row.volume_5m);
      }
      assert.deepEqual(seededCoins.get(bcat)?.volume_5m, { usd: null, usd_complete: false, market_checkpoint: marketCheckpoint, as_of_ms: now });
      assert.deepEqual(seededCoins.get(P.orbit)?.volume_5m, { usd: "0.011", usd_complete: false, market_checkpoint: marketCheckpoint, as_of_ms: now });
      assert.equal(seededCoins.get(P.halo)?.coin_type, orbit, "the open sale and migrated row share a token");
      assert.equal(seededCoins.get(P.halo)?.volume_5m, undefined);
    } finally {
      await publisher.stop();
      await redis.close();
    }
    await admin.query("UPDATE blast_infra_fixture.presales SET sale_token = $1 WHERE presale_id = $2", [coinOf(P.halo, "HALO"), P.halo]);
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_coverage SET started_at_ms = $1", [now - DAY]);
    await admin.query("DELETE FROM blast_infra_fixture.activity WHERE checkpoint = $1 AND tx_slot IN (9001, 9002, 9003)", [marketCheckpoint]);
    const followed = await ok<HomeFollowingResponse>(await following("ben", { mode: "coins", window: "24h" }, "?dex_volume=1"), "home-following-response", "private, no-store");
    assert.equal(followed.mode, "coins");
    assert.equal(followed.coins.find((coin) => coin.symbol === "ORBIT")?.dex_volume?.usd, "0.011");

    const one = INDEXED_POOL_COINS.find((coin) => coin.symbol === "ONE")!;
    const wheels = INDEXED_POOL_COINS.find((coin) => coin.symbol === "Wheels")!;
    await admin.query(`CREATE TABLE blast_infra_fixture.dex_swap_volume_tracked_coverage
      (checkpoint bigint NOT NULL, started_at_ms bigint NOT NULL);
    CREATE VIEW chain_read_v1.dex_swap_volume_tracked_coverage AS SELECT * FROM blast_infra_fixture.dex_swap_volume_tracked_coverage;
    GRANT SELECT ON chain_read_v1.dex_swap_volume_tracked_coverage TO blast_replica, blast_web`);
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_tracked_coverage VALUES ($1, $2)", [marketCheckpoint, now - 2 * HOUR]);
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
      ($1,'cetus',$2,$3,'2.75'), ($1,'bluefin',$2,$3,'0.25'), ($1,'bluefin',$2,$3,NULL)`, [one.coinType, now, marketCheckpoint]);
    const partial = await ok<HomeCoinsPage>(await discover(`${dailyTrending}&dex_swaps=1`), "home-coins-page");
    assert.equal(partial.coins[0]?.coin_type, one.coinType);
    assert.deepEqual(partial.coins[0]?.dex_swaps, expectedCount(null));
    assert.deepEqual(partial.coins[0]?.dex_volume, { usd: "3", usd_complete: false, venues: {
      cetus: { usd: "2.75", usd_complete: false }, bluefin: { usd: "0.25", usd_complete: false },
    } });
    const trackedIds = `?presale=${encodeURIComponent(one.coinType)}&presale=${encodeURIComponent(wheels.coinType)}&dex_volume=1`;
    const uncovered = await ok<HomeCoinsByIds>(await coins(trackedIds), "home-coins-page");
    assert.deepEqual([uncovered.coins[1]?.dex_volume?.usd, uncovered.coins[1]?.dex_volume?.usd_complete], [null, false]);
    const covered = await ok<HomeCoinsByIds>(await coins(`${trackedIds}&window=1h`), "home-coins-page");
    assert.deepEqual(covered.coins[0]?.dex_volume, { usd: "3", usd_complete: false, venues: {
      cetus: { usd: "2.75", usd_complete: true }, bluefin: { usd: "0.25", usd_complete: false },
    } });
    assert.deepEqual([covered.coins[1]?.dex_volume?.usd, covered.coins[1]?.dex_volume?.usd_complete], ["0", true]);

    const faith = INDEXED_POOL_COINS.find((coin) => coin.symbol === "FAITH")!;
    const faithVolume = async (window = "24h") => {
      const byId = await ok<HomeCoinsByIds>(await coins(`${trackedIds}&presale=${encodeURIComponent(faith.coinType)}&window=${window}`), "home-coins-page");
      return byId.coins.find((coin) => coin.coin_type === faith.coinType)?.dex_volume;
    };
    assert.equal(await faithVolume(), undefined, "older shared coverage does not count for FAITH");
    await admin.query(`CREATE TABLE blast_infra_fixture.dex_swap_volume_coin_coverage
      (coin_type text PRIMARY KEY, checkpoint bigint NOT NULL, started_at_ms bigint NOT NULL);
    CREATE VIEW chain_read_v1.dex_swap_volume_coin_coverage AS SELECT * FROM blast_infra_fixture.dex_swap_volume_coin_coverage;
    GRANT SELECT ON chain_read_v1.dex_swap_volume_coin_coverage TO blast_replica, blast_web`);
    assert.equal(await faithVolume(), undefined, "the current writer has yet to reach the coin");
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_coin_coverage VALUES ($1, $2, $3)", [faith.coinType, marketCheckpoint, now - 2 * HOUR]);
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES ($1,'cetus',$2,$3,'31')`, [faith.coinType, now, marketCheckpoint]);
    assert.deepEqual(await faithVolume(), { usd: "31", usd_complete: false, venues: {
      cetus: { usd: "31", usd_complete: false }, bluefin: { usd: null, usd_complete: false },
    } });
    assert.deepEqual(await faithVolume("1h"), { usd: "31", usd_complete: true, venues: {
      cetus: { usd: "31", usd_complete: true }, bluefin: { usd: "0", usd_complete: true },
    } });
    await admin.query("DELETE FROM blast_infra_fixture.dex_swap_volume WHERE coin_type=$1", [faith.coinType]);
    await admin.query("DROP VIEW chain_read_v1.dex_swap_volume_coin_coverage");

    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume SET trade_side = CASE WHEN venue = 'cetus' THEN 'buy' ELSE 'sell' END WHERE coin_type = $1", [one.coinType]);
    const coveredRank = await shadow();
    const dexOrbit = coveredRank.rows.find(row => row.key === P.orbit);
    assert.deepEqual([dexOrbit?.volume_source, dexOrbit?.volume_usd], ["dex_volume", "0.011"]);
    const physical = coveredRank.rows.find(row => row.coin_type === one.coinType);
    assert.deepEqual([physical?.trade_scope, physical?.trades, physical?.traders, physical?.volume_usd, physical?.volume_complete],
      ["cetus_bluefin", 3, null, "3", false], "unpriced physical swaps count without inventing their traders");
    assert.deepEqual(physical?.trade_sides, { buys: 1, sells: 2 }, "an unpriced swap with a known direction counts in the split");
    const quietDex = coveredRank.rows.find(row => row.trade_scope === "cetus_bluefin" && row.trades === 0);
    assert.equal(quietDex?.traders, 0);
    assert.deepEqual(quietDex?.trade_sides, { buys: 0, sells: 0 });
    // The hour was covered. Give the fixture a complete day for the opt-in.
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET started_at_ms=$1", [now - DAY]);
    // The legacy rank and an ordinary request keep their idle tail. The opt-in
    // removes only covered zero counts before pagination, even on a shared base.
    const cached = discoverInstance({ caches: {
      discover: createReadCache<HomeCoinsPage>(10_000, 8, () => now),
      discoverBase: createReadCache<HomeDiscoverBase>(10_000, 2, () => now),
    } });
    const dailyQuery = "?sort=trending&presales=1&dex_swaps=1&ranked=1";
    const readDay = async (suffix: string) => ok<HomeCoinsPage>(await cached(dailyQuery + suffix), "home-coins-page");
    const legacy = await readDay("&limit=50");
    assert.ok(legacy.coins.some(coin => coin.dex_swaps?.count === 0));
    const filtered = await readDay("&limit=50&hide_zero_trades=1");
    assert.ok(filtered.total < legacy.total);
    assert.ok(filtered.coins.every(coin => coin.dex_swaps?.count !== 0));
    assert.equal(filtered.coins.find(coin => coin.coin_type === one.coinType)?.dex_swaps?.count, 3);
    const first = await readDay("&limit=2&hide_zero_trades=1");
    assert.equal(first.pages, Math.ceil(filtered.total / 2));
    assert.equal(first.ranked, filtered.ranked);
    assert.ok(first.next_cursor);
    const nextFiltered = await readDay(`&limit=2&hide_zero_trades=1&cursor=${encodeURIComponent(first.next_cursor)}`);
    assert.deepEqual(symbols([...first.coins, ...nextFiltered.coins]), symbols(filtered.coins.slice(0, 4)));
    assert.deepEqual(await readDay("&limit=50"), legacy);
    await withTransaction(replicaPool, async (tx) => {
      const db = tx.forModule("social");
      const context = { nowMs: now, terms, hiddenKinds: [], includePresales: true, includeDexVolume: true, includeDexSwaps: true };
      const query = HOME_TRENDING_SEED_QUERY;
      const base = await readHomeDiscoverBase(db, query.window, query.stage, context);
      const source = await readDiscoverRankSource(db, context, 1, "24h", { sharedBase: base, seedTrending: true, includeFiltered: true });
      const { trendingSeed, filteredSeed } = await readTrendingSeeds(db, query, context, base);
      const keyOf = (coin: HomeCoin) => coin.presale_id ?? coin.coin_type;
      assert.ok(source.filteredSnapshot);
      for (const [page, rank, seed] of [[legacy, source.snapshot, trendingSeed], [filtered, source.filteredSnapshot, filteredSeed]] as const) {
        assert.equal(rank.total, page.total);
        assert.equal(seed.total, page.total);
        assert.deepEqual(keysOf(rank.rows), page.coins.slice(0, HOME_PAGE_DEFAULT).map(keyOf));
        assert.deepEqual(seed.coins.map(keyOf), page.coins.slice(0, query.limit).map(keyOf));
      }
      const hour = await readDiscoverRankSource(db, context, 1, "1h", { includeFiltered: true });
      assert.equal(hour.filteredSnapshot, undefined);
      assert.equal(hour.snapshot.kind, "home_trending_1h");
    }, { isolationLevel: "REPEATABLE READ" });
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET started_at_ms=$1", [now - MINUTE]);
    const shortRead = await ok<HomeCoinsPage>(await discover(dailyQuery + "&limit=50&hide_zero_trades=1"), "home-coins-page");
    assert.equal(shortRead.coins.find(coin => coin.coin_type === one.coinType)?.dex_swaps?.count, null, "incomplete coverage stays unknown");
    const incomplete = (await shadow()).rows.find(row => row.coin_type === one.coinType);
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
    const manifest = INDEXED_POOL_COINS.find((coin) => coin.symbol === "MANIFEST")!;
    await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
      VALUES ($1,'Manifest','MANIFEST',9)`, [manifest.coinType]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0)`,
    [hex("c002"), manifest.coinType, `${hex("c")}::cetus::Venue`, SUI]);
    await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
      ($1,'cetus',$2,$3,'1.25')`, [manifest.coinType, now - MINUTE, marketCheckpoint]);
    const manifestVolume = async () => {
      const page = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(manifest.coinType)}&dex_volume=1`), "home-coins-page");
      return page.coins[0]?.dex_volume;
    };
    const nativeVolume = { usd: "1.25", usd_complete: true, venues: {
      cetus: { usd: "1.25", usd_complete: true }, bluefin: { usd: "0", usd_complete: true },
    } };
    assert.deepEqual(await manifestVolume(), nativeVolume);
    await admin.query("UPDATE blast_infra_fixture.dex_swap_volume_tracked_coverage SET checkpoint = $1", [marketCheckpoint]);
    assert.deepEqual(await manifestVolume(), nativeVolume);
    await admin.query("DROP VIEW chain_read_v1.dex_swap_volume_tracked_coverage");
    assert.deepEqual(await manifestVolume(), nativeVolume);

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

test("Discover counts and paginates public markets while direct lookup still finds test markets", { skip }, () =>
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
    assert.deepEqual(symbols(byId.coins), ["TEST"]);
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

test("Traders: global pages and literal name, handle and wallet search include 121 inactive accounts", { skip }, () =>
  withFixture(async ({ admin, traders, now }) => {
    const accounts = Array.from({ length: 121 }, (_, i) => ({ account_id: uuid(1000 + i), callsign: `quiet${String(i).padStart(3, "0")}`, display_name: `Quiet Trader ${i}`, wallet: hex((10000 + i).toString(16)) }));
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at, portfolio_public)
      SELECT account_id::uuid, 'did:privy:' || callsign, callsign, display_name, 'x-' || callsign, 'x' || callsign, 'public', to_timestamp($2 / 1000.0), to_timestamp($2 / 1000.0), true
      FROM jsonb_to_recordset($1::jsonb) AS r(account_id text, callsign text, display_name text)`, [JSON.stringify(accounts), now - DAY]);
    await admin.query(`INSERT INTO social_account_wallets (account_id, address, verified_at)
      SELECT account_id::uuid, wallet, to_timestamp($2 / 1000.0) FROM jsonb_to_recordset($1::jsonb) AS r(account_id text, wallet text)`, [JSON.stringify(accounts), now - DAY]);
    await admin.query(`INSERT INTO blast_infra_fixture.wallet_sync(owner, timestamp_ms)
      SELECT wallet, $2 FROM jsonb_to_recordset($1::jsonb) AS r(wallet text)`, [JSON.stringify(accounts), now]);
    // Each inactive wallet has one verified $1 purchase outside the activity window,
    // still held at cost. A bare balance without a purchase cannot establish zero PnL.
    await seedChainRead(admin, {
      activity: accounts.map(({ wallet }) => buy(wallet, QUIET, 1, now - 2 * DAY)),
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
    const third = await ok<HomeTradersPage>(await traders("?limit=50&page=3&window=1h"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([first.total, first.global_total, first.traders.length, second.traders.length, third.traders.length], [122, 122, 50, 50, 22]);
    assert.equal(new Set([...first.traders, ...second.traders, ...third.traders].map((row) => row.key)).size, 122);
    assert.ok(third.traders.every((row) => row.events_total === 0 && row.rank === 1));
    for (const search of ["Quiet Trader 120", "@QUIET120", "@xquiet120", accounts[120].wallet.toUpperCase()]) {
      const page = await ok<HomeTradersPage>(await traders(`?search=${encodeURIComponent(search)}`), "home-traders-page", "public, s-maxage=10");
      assert.deepEqual([page.total, page.global_total, keysOf(page.traders), page.traders[0]?.rank], [1, 122, ["c:quiet120"], 1]);
      assert.doesNotMatch(JSON.stringify(page.traders), new RegExp(`account_id|did:privy|${accounts[120].wallet}`, "i"));
    }
    const noMatches = await ok<HomeTradersPage>(await traders("?search=%25_"), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([noMatches.total, noMatches.traders, noMatches.page], [0, [], 1]);
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [accounts[120].account_id]);
    const privatePage = await ok<HomeTradersPage>(await traders(`?search=${accounts[120].wallet}`), "home-traders-page", "public, s-maxage=10");
    assert.deepEqual([privatePage.total, privatePage.global_total, privatePage.traders], [0, 121, []], "a cached financial read cannot reveal an opted-out account");
    await admin.query("UPDATE social_accounts SET sharing_since = NULL WHERE account_id = $1", [accounts[119].account_id]);
    const neverSharing = await ok<HomeTradersPage>(await traders("?search=@quiet119"), "home-traders-page", "public, s-maxage=10");
    assert.equal(neverSharing.total, 0);
    for (const bad of ["?page=0", "?limit=51", "?search=a&search=b"]) assert.equal((await traders(bad)).status, 400);
    console.log(`Global leaderboard 122 accounts: cold ${Math.round(coldMs)}ms, warm page ${Math.round(warmMs)}ms (local disposable PostgreSQL)`);
  }, { cached: true }));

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
  const bySymbol = new Map(INDEXED_POOL_COINS.map((coin) => [coin.symbol, coin]));
  const manifest = bySymbol.get("MANIFEST")!;
  const wheels = bySymbol.get("Wheels")!;
  const blast = bySymbol.get("BLAST")!;
  const helmet = bySymbol.get("HELMET")!;
  const one = bySymbol.get("ONE")!;
  let snapshots = 0;
  let poolPricesAvailable = true;
  return withFixture(async ({ admin, coins, discover, market, now }) => {
    // The window read every sort shares fills catalog FDV from one snapshot read, and the page reuses it.
    await ok<HomeCoinsPage>(await discover("?page=1&limit=5&sort=newest"), "home-coins-page");
    assert.equal(snapshots, 1);
    await ok<HomeCoinsPage>(await discover("?page=1&limit=5"), "home-coins-page");
    assert.equal(snapshots, 2);
    const page = await ok<HomeCoinsPage>(await discover("?page=2&limit=5&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1"), "home-coins-page");
    // ONE's snapshot FDV ($12.50) lifts it to page 1, above the idle coins with no value.
    const idle = TRACKED.filter((coin) => coin !== one);
    const total = FIXTURE_SYMBOLS.length + TRACKED.length;
    assert.deepEqual([page.page, page.pages, page.total, symbols(page.coins)], [2, Math.ceil(total / 5), total, ["QUIET", ...idle.slice(0, 4).map((coin) => coin.symbol)]]);
    // Each tracked row names its pool's venue, its decimals and its badge.
    const identity = (coin: (typeof TRACKED)[number]) => [coin.coinType, coin.poolKey.split(":")[0], coin.decimals, "verifiedTeam" in coin ? coin.verifiedTeam : undefined];
    assert.deepEqual(page.coins.slice(1).map((coin) => [coin.coin_type, coin.venue, coin.decimals, coin.verified_team]), idle.slice(0, 4).map(identity));
    const first = await ok<HomeCoinsPage>(await discover("?page=1&limit=5&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1"), "home-coins-page");
    const oneRow = first.coins.find((coin) => coin.coin_type === one.coinType);
    assert.deepEqual([oneRow?.coin_type, oneRow?.venue, oneRow?.decimals, oneRow?.verified_team], [one.coinType, "cetus", 6, undefined]);
    assert.equal(snapshots, 4);
    const every = await ok<HomeCoinsPage>(await discover("?limit=50&mobile_market=1&live_inputs=1&rolling_change=1&dex_volume=1"), "home-coins-page");
    assert.deepEqual(every.coins.filter((coin) => TRACKED_SYMBOLS.includes(coin.symbol)).map((coin) => [coin.coin_type, coin.venue, coin.decimals, coin.verified_team]),
      [one, ...idle].map(identity));
    const wheelsRow = every.coins.find((coin) => coin.coin_type === wheels.coinType);
    const manifestRow = every.coins.find((coin) => coin.coin_type === manifest.coinType);
    assert.ok(wheelsRow && oneRow && manifestRow);
    assert.deepEqual([wheelsRow.price_usd, wheelsRow.fdv_usd, wheelsRow.mobile_market?.market_cap_usd], ["0.01", null, null]);
    assert.deepEqual([oneRow.price_usd, oneRow.price_as_of_ms, oneRow.fdv_usd], ["0.000625", now - MINUTE, "12.50"]);
    assert.deepEqual(oneRow.mobile_market, { market_cap_usd: "9.38", change_1h_bps: null });
    assert.deepEqual([oneRow.live_inputs?.total_supply, oneRow.live_inputs?.circulating_supply], ["20000000000", "15000000000"]);
    assert.equal(oneRow.change_24h_bps, null);
    assert.equal(oneRow.live_inputs?.price_checkpoint, undefined);
    assert.deepEqual([manifestRow.presale_id, manifestRow.sale, manifestRow.launch_id, manifestRow.launched_ms], [null, null, null, null]);
    assert.deepEqual([manifestRow.price_usd, manifestRow.holders, manifestRow.fdv_usd, manifestRow.spark], [null, null, null, []]);
    assert.equal(manifestRow.dex_volume, undefined);
    assert.equal(manifestRow.rank.why, "No indexed activity in the last 24h");
    const saved = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(one.coinType)}`), "home-coins-page");
    assert.deepEqual([symbols(saved.coins), saved.missing, saved.pool_volumes?.[one.coinType]], [["ONE"], [], null]);
    assert.deepEqual([saved.coins[0]?.price_usd, saved.coins[0]?.fdv_usd], ["0.000625", "12.50"]);
    assert.equal((await market(`?coin=${encodeURIComponent(one.coinType)}`)).status, 404);

    const shownPresaleId = hex("c001");
    await seedChainRead(admin, {
      presales: [
        presale(shownPresaleId, "Wheels", "migrated", { sale_token: wheels.coinType, venue: "cetus" }),
        presale(hex("c002"), "HELMET", "migrated", {
          sale_token: helmet.coinType, quote_type: CREATE_TEST_SUI_QUOTE_TYPE, quote_symbol: "TEST_SUI", quote_decimals: 9,
        }),
        presale(hex("c004"), "BLAST", "migrated", {
          sale_token: blast.coinType, sale_symbol: null, sale_name: null, sale_icon_url: null, sale_decimals: null,
        }),
      ],
      prices: [{ coin_type: one.coinType, usd_price: "0.002", as_of_ms: now, source: "pool" }],
    });
    await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
      VALUES ($1,'MANIFEST','MANIFEST',9), ($2,'Usd Coin','USDC',6)`, [manifest.coinType, QUOTE]);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'bluefin',$1,$4,40000,0)`,
    [hex("c003"), manifest.coinType, `${hex("f")}::bluefin::Venue`, QUOTE]);
    const overlaps = await ok<HomeCoinsPage>(await discover("?mobile_market=1&limit=50"), "home-coins-page");
    // HELMET's and BLAST's presales take their pools off the list; Wheels and MANIFEST each keep one row.
    assert.equal(overlaps.total, FIXTURE_SYMBOLS.length + TRACKED.length - 2);
    assert.deepEqual(overlaps.coins.filter((coin) => coin.coin_type === manifest.coinType)
      .map((coin) => [coin.venue, coin.quote.symbol, coin.verified_team]), [["bluefin", "USDC", true]]);
    assert.deepEqual(overlaps.coins.filter((coin) => coin.coin_type === wheels.coinType).map((coin) => [coin.presale_id, coin.price_usd]), [[shownPresaleId, null]]);
    assert.ok(!overlaps.coins.some((coin) => coin.coin_type === helmet.coinType || coin.coin_type === blast.coinType));
    // Known deployer only keeps exactly the coins the badge marks, Blast v1 coins included, in the same order.
    const everyCoin = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    const known = await ok<HomeCoinsPage>(await discover("?known_deployer=1&limit=50"), "home-coins-page");
    assert.deepEqual(symbols(known.coins), symbols(everyCoin.coins.filter((coin) => coin.verified_team === true)));
    assert.equal(known.total, known.coins.length);
    assert.ok(known.coins.some((coin) => coin.coin_type === manifest.coinType));
    assert.ok(!known.coins.some((coin) => coin.coin_type === one.coinType));
    const indexedOne = overlaps.coins.find((coin) => coin.coin_type === one.coinType);
    assert.deepEqual([indexedOne?.price_usd, indexedOne?.price_as_of_ms, indexedOne?.fdv_usd, indexedOne?.mobile_market?.market_cap_usd], ["0.002", now, "40.00", "30.00"]);
    poolPricesAvailable = false;
    const oneQuery = `?presale=${encodeURIComponent(one.coinType)}&mobile_market=1`;
    const supplyOnly = await ok<HomeCoinsByIds>(await coins(oneQuery), "home-coins-page");
    assert.deepEqual([supplyOnly.coins[0]?.price_usd, supplyOnly.coins[0]?.fdv_usd, supplyOnly.coins[0]?.mobile_market?.market_cap_usd], ["0.002", "40.00", "30.00"]);

    await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      VALUES ($1,6,$2,40000,$3,30000000000,5000000000)`, [one.coinType, W.anon, now]);
    const readsBeforeIndexedSupply = snapshots;
    const indexedSupply = await ok<HomeCoinsByIds>(await coins(oneQuery), "home-coins-page");
    assert.deepEqual([indexedSupply.coins[0]?.fdv_usd, indexedSupply.coins[0]?.mobile_market?.market_cap_usd], ["60.00", "50.00"]);
    assert.equal(snapshots, readsBeforeIndexedSupply);
  }, {
    trackedPoolMarket: async (now) => {
      snapshots += 1;
      const asOfMs = now - MINUTE;
      return {
        [one.coinType]: {
          ...(poolPricesAvailable && { price: { priceUsd: "0.000625", asOfMs } }),
          totalSupplyAtoms: "20000000000",
          circulatingSupplyAtoms: "15000000000",
        },
        [wheels.coinType]: { price: { priceUsd: "0.01", asOfMs } },
      };
    },
  });
});

test("FAITH uses its SUI pool identity and starts its Home history at registration", { skip }, () => {
  const faith = INDEXED_POOL_COINS.find((coin) => coin.symbol === "FAITH")!;
  const start = faith.trackingStartedAtMs;
  const firstPrice = start + 5 * MINUTE;
  const clock = start + 15 * MINUTE;
  const step = 5 * MINUTE;
  return withFixture(async ({ admin, coins }) => {
    const history = (points: readonly (readonly [number, string])[]) => points.map(([at, price]) => ({
      coin_type: faith.coinType, resolution: "5m" as const, bucket_ms: Math.floor(at / step) * step,
      usd_price: price, as_of_ms: at, source: "pyth" as const,
    }));
    const byId = `?presale=${encodeURIComponent(faith.coinType)}&mobile_market=1`;
    await seedChainRead(admin, {
      prices: [{ coin_type: faith.coinType, usd_price: "35000", as_of_ms: start - MINUTE, source: "pyth" }],
      price_history: history([[clock - DAY - MINUTE, "30000"], [start - MINUTE, "35000"]]),
    });
    for (const suffix of ["", "&rolling_change=1"]) {
      const before = await ok<HomeCoinsByIds>(await coins(byId + suffix), "home-coins-page");
      assert.deepEqual([before.coins[0]?.price_usd, before.coins[0]?.price_as_of_ms, before.coins[0]?.spark], [null, null, []]);
    }

    await admin.query("UPDATE blast_infra_fixture.prices SET usd_price='44000', as_of_ms=$2 WHERE coin_type=$1", [faith.coinType, clock]);
    await seedChainRead(admin, { price_history: history([[firstPrice, "40000"], [clock, "44000"]]) });
    const page = await ok<HomeCoinsByIds>(await coins(byId + "&rolling_change=1"), "home-coins-page");
    const coin = page.coins[0];
    assert.ok(coin);
    assert.deepEqual([coin.coin_type, coin.venue, coin.decimals, coin.quote.symbol, coin.quote.decimals],
      [faith.coinType, "cetus", 9, "SUI", 9]);
    assert.deepEqual([coin.change_24h_bps, coin.change_24h_from_ms, coin.mobile_market?.change_1h_bps], [1000, firstPrice, null]);
    assert.deepEqual(coin.spark, [[firstPrice, "40000"], [clock, "44000"]]);
  }, { now: clock });
});

test("Tracked pool coins date Age from their package publish and share Top 10 of the node supply", { skip }, () => {
  const bySymbol = new Map(INDEXED_POOL_COINS.map((coin) => [coin.symbol, coin]));
  const one = bySymbol.get("ONE")!;
  const helmet = bySymbol.get("HELMET")!;
  const published = new Map<string, number>([[one.coinType, 1_700_000_000_000], [helmet.coinType, 1_690_000_000_000]]);
  const asked: string[] = [];
  let nodeDown = false;
  return withFixture(async ({ admin, coins, discover, holders, now }) => {
    await seedChainRead(admin, {
      coin_balances: [
        { coin_type: one.coinType, owner: W.anon, balance: "3000000000", updated_checkpoint: 45_000 },
        { coin_type: one.coinType, owner: W.solo, balance: "1500000000", updated_checkpoint: 45_000 },
        // Its tracked pool's own balance is never a holder.
        { coin_type: one.coinType, owner: one.poolKey.slice(one.poolKey.indexOf(":") + 1), balance: "9000000000", updated_checkpoint: 45_000 },
      ],
    });
    const saved = await ok<HomeCoinsByIds>(await coins(`?presale=${encodeURIComponent(one.coinType)}&presale=${encodeURIComponent(helmet.coinType)}`), "home-coins-page");
    assert.deepEqual(saved.coins.map((coin) => [coin.symbol, coin.launched_ms]), [["ONE", 1_700_000_000_000], ["HELMET", 1_690_000_000_000]]);
    // 3 and 1.5 of the node's 15 circulating: 20 % and 10 %, 30 % together.
    const [oneRow] = saved.coins;
    assert.deepEqual(oneRow?.top_holders.holders.map((holder) => holder.share_bps), [2_000, 1_000]);
    assert.equal(oneRow?.top_holders.share_bps, 3_000);
    const oneStats = (await ok<HomeCoinsPage>(await discover("?limit=50&trader_stats=1"), "home-coins-page")).coins.find((coin) => coin.coin_type === one.coinType)?.trader_stats;
    assert.deepEqual([oneStats?.top10_bps, oneStats?.dev], [3_000, null], "an ecosystem coin: Top 10 of the node supply, no dev");
    // The node's supply read fails: the hold's last good supply still places the Top 10, as the Trending seed renders it.
    nodeDown = true;
    const heldStats = (await ok<HomeCoinsPage>(await discover("?limit=49&trader_stats=1"), "home-coins-page")).coins.find((coin) => coin.coin_type === one.coinType)?.trader_stats;
    assert.equal(heldStats?.top10_bps, 3_000, "the held supply places the Top 10");
    nodeDown = false;
    // Its holders list (the coin page's Holders panel) has the same holders and shares, not a 404.
    const oneHolders = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(one.coinType)}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(oneHolders.holders.map((holder) => [holder.balance, holder.share_bps]), [["3000000000", 2_000], ["1500000000", 1_000]]);

    const page = await ok<HomeCoinsPage>(await discover("?limit=50"), "home-coins-page");
    const launchedOf = (coinType: string) => page.coins.find((coin) => coin.coin_type === coinType)?.launched_ms;
    assert.deepEqual([launchedOf(one.coinType), launchedOf(helmet.coinType)], [1_700_000_000_000, 1_690_000_000_000]);
    // A tracked coin with no publish time read stays undated; a Blast launch keeps its own launch.
    assert.equal(launchedOf(bySymbol.get("MANIFEST")!.coinType), null);
    assert.equal(page.coins.find((coin) => coin.symbol === "ORBIT")?.launched_ms, now - 2 * DAY);
    // Only tracked pool coins are ever asked for.
    const tracked = new Set<string>(INDEXED_POOL_COINS.map((coin) => coin.coinType));
    assert.ok(asked.length > 0 && asked.every((coinType) => tracked.has(coinType)));
  }, {
    trackedPoolMarket: async () => {
      if (nodeDown) throw new Error("node supply read failed");
      return { [one.coinType]: { totalSupplyAtoms: "20000000000", circulatingSupplyAtoms: "15000000000" } };
    },
    holderHealth: createHolderHealthHold(),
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
    assert.deepEqual(seventyRow?.trader_stats, { top10_bps: 40, dev: { bps: 0, sold: false }, net_usd: "5.00", net_as_of_ms: seventyRow?.activity.to_ms }, "a curve's net is counted to the activity window's end");
    await seedChainRead(admin, {
      activity: [activity("trade_sell", W.anon, null, now - MINUTE, { checkpoint: 49999, tx_slot: 1, coin_type: seventy, coin_amount: "1000000000", quote_amount: "2000000", usd_value: "2" })],
      coin_balances: [{ coin_type: seventy, owner: W.anon, balance: "10000000000", updated_checkpoint: 45_000 }],
    });
    const sold = await statsAt("limit=49");
    assert.deepEqual(sold?.trader_stats, { top10_bps: 140, dev: { bps: 100, sold: true }, net_usd: "3.00", net_as_of_ms: sold?.activity.to_ms }, "the launcher's own sell marks the dev sold");
    // A supply that cannot place the Top 10 (here all of it burned to 0x0, read as 0) is not "no Top 10 share": the row,
    // as the Trending seed renders it, goes without trader_stats until the share can be placed.
    await admin.query("UPDATE coins SET balance_0x0 = currency_supply WHERE coin_type = $1", [seventy]);
    const unplaced = await statsAt("limit=48");
    assert.ok(unplaced, "the row still lists");
    assert.equal(unplaced.trader_stats, undefined, "no top10_bps: null for a supply the read cannot place");
    await admin.query("UPDATE coins SET balance_0x0 = 0 WHERE coin_type = $1", [seventy]);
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
    const ecosystemGraduate = TRACKED.find((coin) => !BLAST_V1_COINS.some((v1coin) => v1coin.coinType === coin.coinType))!;
    await insert(hex("ec1"), ecosystemGraduate.coinType, "cetus", ecosystemGraduate.symbol);
    const graduated = await ok<HomeCoinsPage>(await discover("?stage=graduated&sort=market_cap&curve=1&limit=50"), "home-coins-page");
    assert.ok(graduated.coins.every((coin) => coin.lifecycle === "migrated" && coin.curve?.lifecycle !== "live"), "no sale and no curve still filling");
    assert.deepEqual(graduated.coins.find((coin) => coin.coin_type === native)?.curve, { lifecycle: "migrated", progress_bps: 10_000, quote_remaining: "0" });
    assert.equal(graduated.coins.find((coin) => coin.coin_type === native)?.graduated_ms, now - 2 * DAY);
    assert.equal(graduated.coins.find((coin) => coin.symbol === "BLUE")?.curve, null, "a coin that never had a curve");
    // Graduated is Blast's own: migrated curves, migrated sales and V1 coins, never an ecosystem coin, which Trending still lists.
    const v1: readonly string[] = BLAST_V1_COINS.map((coin) => coin.symbol);
    const ecosystem = TRACKED_SYMBOLS.filter((symbol) => !v1.includes(symbol));
    assert.deepEqual(graduated.coins.filter((coin) => TRACKED_SYMBOLS.includes(coin.symbol)).map((coin) => coin.symbol).sort(), [...v1, ecosystemGraduate.symbol].sort());
    assert.ok(["NATIVE", "ORBIT"].every((symbol) => symbols(graduated.coins).includes(symbol)), "a curve graduate and a sale graduate");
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

    // Keyset pages over the mixed list: the same items, none twice.
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: HomeCoinsPage = await ok<HomeCoinsPage>(await discover(`?sort=relevant&presales=1&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`), "home-coins-page");
      paged.push(...symbols(page.coins));
      cursor = page.next_cursor;
    } while (cursor);
    assert.deepEqual(paged, shown);

    // Without the flag, or on any other order, no presale that is not trading yet.
    const notTrading = ["SOON", "PEND", "ENDED", "HALO"];
    // Home's Trending (`sort=trending`) takes the same candidates as the legacy relevance order.
    const trendingShown = symbols((await ok<HomeCoinsPage>(await discover("?sort=trending&presales=1&limit=50"), "home-coins-page")).coins);
    assert.deepEqual(trendingShown.filter((symbol) => notTrading.includes(symbol)).sort(), [...notTrading].sort());
    for (const query of ["?sort=relevant&limit=50", "?sort=trending&limit=50", "?sort=held&presales=1&limit=50", "?sort=newest&presales=1&limit=50"]) {
      const page = await ok<HomeCoinsPage>(await discover(query), "home-coins-page");
      assert.deepEqual(symbols(page.coins).filter((symbol) => notTrading.includes(symbol)), [], query);
    }
    // Filters still apply: a sale not trading yet is never tradable.
    const tradable = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&tradable=1&limit=50"), "home-coins-page");
    assert.deepEqual(symbols(tradable.coins).filter((symbol) => notTrading.includes(symbol)), []);
  }));

test("Trending with presales: live curves traded in the window rank beside every coin; idle, dust and other orders stay off", { skip }, () =>
  withFixture(async ({ admin, discover, discoverInstance, replicaPool, now }) => {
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

    // A paid spot reaches a coin Trending's own source leaves out. COLD last
    // traded two days ago, so it is absent from every list above -- and a quiet
    // coin is exactly the kind that buys visibility. Without reading the paid
    // keys by id, the buyer pays 25 SUI and is lifted nowhere.
    await admin.query(
      `INSERT INTO mission_control_promoted_coin
         (id, coin_key, buyer_address, amount_mist, price_version, hours, state, digest, started_at, ends_at)
       VALUES (gen_random_uuid(), $1, $2, 25000000000, '2026-12-11', 24, 'paid', $3,
               to_timestamp($4 / 1000.0), to_timestamp($5 / 1000.0))`,
      [cold, W.anon, "8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", now - DAY + 1_000, now + 1_000],
    );
    const ends = now + 1_000;
    // The full public request and the publisher's shared cut must agree on
    // the actual quiet curve, including its identity and exact paid-through time.
    async function compareTrending(at: number, active: boolean) {
      const request = discoverInstance({ now: () => at });
      const response = await request(withHomeDiscoverDetails("?window=24h&sort=trending&presales=1&limit=12"));
      assert.equal(response.status, 200);
      const http = homeCoinsPageReadSchema.parse(await response.json());
      const opted = await request(withHomeDiscoverDetails("?window=24h&sort=trending&presales=1&limit=12&hide_zero_trades=1"));
      const day = homeCoinsPageReadSchema.parse(await opted.json());
      const keyOf = (coin: HomeCoin) => coin.presale_id ?? coin.coin_type;
      const expected = active ? [[cold, ends]] : [];
      assert.deepEqual(http.coins.flatMap((coin) => coin.promoted_until_ms ? [[keyOf(coin), coin.promoted_until_ms]] : []), expected);
      assert.equal(http.coins.some((coin) => coin.coin_type === cold), active);
      await withTransaction(replicaPool, async (tx) => {
        const db = tx.forModule("social");
        const query = HOME_TRENDING_SEED_QUERY;
        const read = { nowMs: at, terms, hiddenKinds: [], includePromoted: promotedSpotsRead(),
          includeDexVolume: true, includeCurve: true, includePresales: true, includeMobileMarket: true, includeLiveInputs: true };
        const base = await readHomeDiscoverBase(db, query.window, query.stage, read);
        const source = await readDiscoverRankSource(db, read, 1, query.window, { sharedBase: base, seedTrending: true });
        const rows = homeRankSnapshotSchema.parse(JSON.parse(encodeDiscoverShadow(source.snapshot))).rows;
        const seed = await readHomeDiscover(db, query, read, async () => base);
        assert.deepEqual(rows.map((row) => row.key), http.coins.slice(0, HOME_PAGE_DEFAULT).map(keyOf));
        assert.deepEqual(rows.flatMap((row) => row.promoted_until_ms ? [[row.key, row.promoted_until_ms]] : []), expected);
        assert.deepEqual(seed.coins.map((row) => [keyOf(row), row.promoted_until_ms]), http.coins.map((row) => [keyOf(row), row.promoted_until_ms]));
        assert.equal("promoted_until_ms" in rows[0]!, false);
        const { filteredSnapshot } = await readDiscoverRankSource(db, read, 1, query.window, { sharedBase: base, seedTrending: true, includeFiltered: true });
        const { filteredSeed } = await readTrendingSeeds(db, query, read, base);
        assert.ok(filteredSnapshot);
        assert.equal(filteredSnapshot.total, day.total);
        assert.equal(filteredSeed.total, day.total);
        assert.deepEqual(keysOf(filteredSnapshot.rows), day.coins.slice(0, HOME_PAGE_DEFAULT).map(keyOf));
        assert.deepEqual(filteredSeed.coins.map(keyOf), day.coins.map(keyOf));
        assert.deepEqual(filteredSnapshot.rows.flatMap((row) => row.promoted_until_ms ? [[row.key, row.promoted_until_ms]] : []), expected);
        assert.deepEqual(filteredSeed.coins.flatMap((coin) => coin.promoted_until_ms ? [[keyOf(coin), coin.promoted_until_ms]] : []), expected);
        assert.deepEqual(day.coins.flatMap((coin) => coin.promoted_until_ms ? [[keyOf(coin), coin.promoted_until_ms]] : []), expected);
        if (!active) return;
        const dayQuery = { ...query, hideZeroTrades: true } as const;

        // Compare with a separately read organic cut, not the paid candidate list with its marks removed.
        const organicBase = await readHomeDiscoverBase(db, query.window, query.stage, { ...read, includePromoted: false });
        const control = selectHomeDiscoverPage(organicBase, query, null, at);
        assert.deepEqual(selectHomeDiscoverPage(base, dayQuery, null, ends), selectHomeDiscoverPage(organicBase, dayQuery, null, at));
        const reused = selectHomeDiscoverPage(base, query, null, ends);
        assert.deepEqual(reused, control, "expired cached orders cannot change rank, page, total, cursor or disclosures");
        assert.ok(!reused.page.some((row) => row.coinType === cold));
        const expiredRank = await readDiscoverRankSource(db, { ...read, nowMs: ends }, 2, query.window, { sharedBase: base });
        assert.ok(!expiredRank.snapshot.rows.some((row) => row.coin_type === cold));
        const expiredSeed = await readHomeDiscover(db, query, { ...read, nowMs: ends }, async () => base);
        assert.ok(!expiredSeed.coins.some((coin) => coin.coin_type === cold));
        const organic = control.page;
        const quiet = base.candidates.find((row) => row.coinType === cold);
        assert.ok(quiet && base.promotedOnly?.includes(cold));
        const alone = selectHomeDiscoverPage({ ...base, candidates: [quiet] }, query, null, at);
        assert.deepEqual([alone.page, alone.total, alone.paidUntil.size], [[], 0, 0], "no organic leader means no paid row");
        const idle = organic.slice(0, 5).map((row, i) => ({
          ...row, inputs: { ...row.inputs, volume: 0, activity: 0, breadth: 0, recency: 0 }, fdvUsd: 10 - i,
        }));
        assert.equal(idle.length, 5);
        const outranksIdle = { ...quiet, fdvUsd: 1_000 };
        const candidates = [outranksIdle, ...idle];
        const withoutProvenance = selectHomeDiscoverPage({ ...base, candidates, promotedOnly: [], promoted: [] }, query, null, at);
        assert.equal(withoutProvenance.page[0]?.coinType, cold, "fixture makes COLD win the idle tie without the safeguard");
        // Even a coin in the ordinary source needs a paid seat if its day count
        // is known zero. Null and missing counts remain eligible for #1.
        const zero = { usd: "0", usd_complete: true };
        const volume = { ...zero, venues: { cetus: zero, bluefin: zero } };
        const swaps = { scope: "cetus_bluefin", count: 0, market_checkpoint: 1, to_ms: at } as const;
        const covered = { ...base, candidates, promotedOnly: [], dexVolumes: new Map([[cold, { volume, swaps }]]) };
        const zeroPaid = selectHomeDiscoverPage(covered, dayQuery, null, at);
        assert.deepEqual(zeroPaid.page, [idle[0], outranksIdle, ...idle.slice(1)]);
        assert.deepEqual([...zeroPaid.paidUntil], [[cold, ends]]);
        assert.deepEqual(selectHomeDiscoverPage(covered, dayQuery, null, ends).page, idle);
        assert.equal(selectHomeDiscoverPage({ ...covered, candidates: [outranksIdle] }, dayQuery, null, at).total, 0);
        const unknown = new Map([[cold, { volume, swaps: { ...swaps, count: null } }]]);
        assert.equal(selectHomeDiscoverPage({ ...covered, dexVolumes: unknown }, dayQuery, null, at).page[0], outranksIdle);
        const sale = organicBase.candidates.find((row) => row.sale);
        assert.ok(sale);
        const sameToken = { ...sale, coinType: cold, facts: { ...sale.facts, coin_type: cold } };
        assert.deepEqual(selectHomeDiscoverPage({ ...covered, candidates: [sameToken] }, dayQuery, null, at).page, [sameToken]);
        const seated = selectHomeDiscoverPage({ ...base, candidates }, query, null, at);
        assert.deepEqual(seated.page, [idle[0], outranksIdle, ...idle.slice(1)]);
        assert.deepEqual([...seated.paidUntil], [[cold, ends]]);
        const short = selectHomeDiscoverPage({ ...base, candidates: candidates.slice(0, 3) }, query, null, at);
        assert.deepEqual(short.page, [idle[0], outranksIdle, idle[1]]);
        assert.deepEqual([...short.paidUntil], [[cold, ends]]);
        const reserved = idle.slice(1).map(({ facts }) => ({
          coinKey: facts.presale_id ?? facts.coin_type, startedAtMs: at - HOUR, endsAtMs: ends,
        }));
        const full = selectHomeDiscoverPage({ ...base, candidates, promoted: [...reserved, ...base.promoted] }, query, null, at);
        assert.deepEqual(full.page, idle, "a paid-only addition without a free seat cannot leak into organic results");
        assert.equal(full.paidUntil.has(cold), false);
        const [leader, keeper] = organic.slice(0, 2).map(({ facts }) => facts.presale_id ?? facts.coin_type);
        assert.ok(leader && keeper);
        const promoted = [leader, keeper].map((coinKey) => ({ coinKey, startedAtMs: at - HOUR, endsAtMs: ends }));
        const held = selectHomeDiscoverPage({ ...base, promoted }, query, null, at);
        assert.deepEqual(held.page, organic, "an organic top-five coin keeps its place");
        assert.deepEqual([...held.paidUntil], [[keeper, ends]], "the paid keeper is marked but the leader never is");
        assert.equal(selectHomeDiscoverPage(base, { ...query, page: 2 }, null, at).paidUntil.size, 0);
        assert.equal(selectHomeDiscoverPage(base, { ...query, limit: 3 }, null, at).paidUntil.size, 0);
      }, { isolationLevel: "REPEATABLE READ" });
    }
    const promotedRead = process.env.BLAST_PROMOTED_SPOTS_READ;
    process.env.BLAST_PROMOTED_SPOTS_READ = "1";
    try {
      const paid = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&curve=1&limit=50"), "home-coins-page", "public, s-maxage=1");
      assert.ok(shownCurves(paid).includes("COLD"), "the coin that paid is in the list it paid to be in");
      const place = symbols(paid.coins).indexOf("COLD");
      assert.ok(place > 0, "and never in the first spot, which is not for sale");
      assert.ok(place < 5, `within the paid spots, not merely present (was ${place + 1})`);
      assert.equal(paid.coins[place]?.promoted_until_ms, ends);
      await compareTrending(now, true);
      let clock = now;
      const cachedTrending = discoverInstance({ now: () => clock, shared: createPublicPresaleReader(() => clock), caches: {
        discover: createReadCache<HomeCoinsPage>(10_000, 8, () => clock, { ms: 20_000, label: "test" }),
        paidDiscover: createReadCache<HomeCoinsPage>(10_000, 8, () => clock),
        discoverBase: createReadCache<HomeDiscoverBase>(10_000, 4, () => clock),
      } });
      const requests = [
        "?sort=trending&presales=1&limit=12&dex_swaps=1&hide_zero_trades=1",
        "?sort=trending&presales=1&limit=12",
        "?sort=trending&window=1h&presales=1&limit=12",
        "?sort=relevant&presales=1&limit=12",
      ];
      for (const request of requests) {
        const response = await cachedTrending(request);
        assert.equal(response.headers.get("cache-control"), "public, s-maxage=1", request);
        const page = homeCoinsPageReadSchema.parse(await response.json());
        assert.equal(page.coins.find((coin) => coin.coin_type === cold)?.promoted_until_ms, ends, request);
      }
      // Two seconds apart, within both the normal ten-second cache lifetime
      // and the stale refresh window. The same base can still be reused.
      clock = ends + 1_000;
      for (const request of requests) {
        const page = homeCoinsPageReadSchema.parse(await (await cachedTrending(request)).json());
        assert.ok(!page.coins.some((coin) => coin.coin_type === cold), request);
      }
      for (const query of ["?sort=held&presales=1", "?sort=trending&presales=1&tradable=1"]) {
        const other = await ok<HomeCoinsPage>(await discover(query), "home-coins-page");
        assert.ok(other.coins.every((coin) => !("promoted_until_ms" in coin)), query);
      }
      await compareTrending(ends, false);
      process.env.BLAST_PROMOTED_SPOTS_READ = "0";
      await compareTrending(now, false);
      const unpaid = await ok<HomeCoinsPage>(await discover("?sort=relevant&presales=1&curve=1&limit=50"), "home-coins-page");
      assert.deepEqual(shownCurves(unpaid).sort(), ["HOT", "SOLD", "WARM"], "with the read off COLD is absent again");
    } finally {
      if (promotedRead === undefined) delete process.env.BLAST_PROMOTED_SPOTS_READ;
      else process.env.BLAST_PROMOTED_SPOTS_READ = promotedRead;
    }

    // Keyset pages over the mixed list: the same items, none twice.
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: HomeCoinsPage = await ok<HomeCoinsPage>(await discover(`?sort=relevant&presales=1&curve=1&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`), "home-coins-page");
      paged.push(...symbols(page.coins));
      cursor = page.next_cursor;
    } while (cursor);
    assert.deepEqual(paged, symbols(day.coins));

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
    await curve("d04", "STALE", 9 * DAY);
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
    // Any other age reads New's whole week.
    assert.deepEqual(symbolsOf(await ok<HomeCoinsPage>(await discover("?stage=new&sort=newest&limit=50"), "home-coins-page")), symbolsOf(week));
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
    const launch = async (id: string, symbol: string, agoMs: number, xSubject: string, { lifecycle = "live", creator = null }: { lifecycle?: string; creator?: string | null } = {}) => {
      const coinType = coinOf(hex(id), symbol);
      const poolKey = `blast_curve:${hex(`${id}0`)}`;
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,$4,41000,$5,'0',$6)`, [poolKey, coinType, QUOTE, lifecycle, now - agoMs, { graduation_target: "8000000000" }]);
      await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
        VALUES ($1,9,$2,$3,'{}',$4,41000,$5,1000000000000,0)`, [coinType, W.anon, creator, poolKey, now - agoMs]);
      await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, publication, coin_type, published_launch_id, published_at, creator_x_subject, creator_x_commitment)
        VALUES (gen_random_uuid(), $1, 1, '{}', '{}', $2, $3, now(), $4, sha256(convert_to($3, 'UTF8')))`, [A.maya, coinType, hex(id), xSubject]);
      return { coin_type: coinType, launch_id: hex(id) };
    };
    const early = await launch("f1", "EARLY", 5 * DAY, subject, { lifecycle: "migrated" });
    const mid = await launch("f2", "MID", 3 * DAY, subject);
    const late = await launch("f3", "LATE", 2 * DAY, subject);
    const claimed = await launch("f4", "CLAIMED", DAY, subject, { creator: W.mayaA });
    const alone = await launch("f5", "ALONE", DAY, other);
    const plain = { coin_type: coinOf(hex("f6"), "PLAIN"), launch_id: null };
    const page = [mid, late, claimed, alone, plain];
    const rows = await readMadeForCounts({ replica, primary }, page);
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
    const busyRows = await readMadeForCounts({ replica, primary }, [newer, newest]);
    assert.deepEqual(new Map(busyRows.map((row) => [row.coin_type, row])), new Map([newer, newest].map(({ coin_type }) => [coin_type, { coin_type, x_subject: busy, launches: 200, graduated: 0 }])), "a coin past the cap is still named; its count stops at the cap");
    assert.deepEqual(await readMadeForCounts({ replica }, page), [], "without the primary, no coin is named");
    // X lookups are off in tests: the page shows these coins without a line rather than a raw id.
    assert.equal((await readAppHomeMadeFor({ replica, primary }, page)).size, 0);
  }));

test("App Home: New and Bonding rank by fill, and rows carry links and the latest trade", { skip }, () =>
  withFixture(async ({ admin, appHome, coins, discover, now }) => {
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'USD Coin','USDC',6)", [QUOTE]);
    // Targets of 8,000 USDC: over the dust line.
    const curve = async (id: string, symbol: string, percent: number, agoMs: number, { lifecycle = "live", description = null }: { lifecycle?: string; description?: string | null } = {}) => {
      const coinType = coinOf(hex(id), symbol);
      await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,description,decimals) VALUES ($1,$2,$2,$3,9)", [coinType, symbol, description]);
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,$4,41000,$5,$6,$7)`, [`blast_curve:${hex(`${id}0`)}`, coinType, QUOTE, lifecycle, now - agoMs, String(80_000_000 * percent), { graduation_target: "8000000000" }]);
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
      coinsByPercent.set(percent, await curve(`e${percent}`, `D${percent}`, percent, (percent === 95 ? 3 : 2) * DAY, percent === 95 ? { description: 'Ninety-five || {"website":"https://d95.example/","twitter":"https://x.com/d95"}' } : {}));
    }
    await curve("e01", "READY", 1, 3 * DAY, { lifecycle: "migration_ready" });
    const old = await curve("e04", "OLD48", 48, 30 * DAY);
    // D90's creator published its launch draft with links: read on the primary, the replica role cannot.
    await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at)
      VALUES (gen_random_uuid(), $1, 1, '{"site":"","x_handle":"d90team","telegram":"d90chat"}', $2, $3, now())`, [A.maya, coinsByPercent.get(90), hex("e900")]);
    // Maya launched GONE (graduated), then D95, then D99; priv (a private account) launched D80;
    // late launched D75 two days before going public, so that launch stays unnamed (naming rule).
    const launched = async (coinType: string, creator: string, poolKey: string, agoMs: number) => admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      VALUES ($1,9,$2,$2,'{}',$3,41000,$4,1000000000000,0)`, [coinType, creator, poolKey, now - agoMs]);
    const gone = coinOf(hex("e03"), "GONE");
    await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
      VALUES ($1,'blast_curve',$2,$3,'migrated',41000,$4,'0',$5)`, [`blast_curve:${hex("e030")}`, gone, QUOTE, now - 5 * DAY, { graduation_target: "8000000000" }]);
    await launched(gone, W.mayaA, `cetus:${hex("e031")}`, 5 * DAY);
    await launched(coinsByPercent.get(95)!, W.mayaA, `blast_curve:${hex("e950")}`, 6 * DAY);
    await launched(coinsByPercent.get(99)!, W.mayaA, `blast_curve:${hex("e990")}`, 2 * DAY);
    // A worker named on the ticket must never acquire Maya's launch history.
    await admin.query("UPDATE coins SET creator=$1 WHERE coin_type=$2", [W.priv, coinsByPercent.get(95)]);
    await launched(coinsByPercent.get(80)!, W.priv, `blast_curve:${hex("e800")}`, 2 * DAY);
    await launched(coinsByPercent.get(75)!, W.late, `blast_curve:${hex("e750")}`, 2 * DAY);
    // A curve at 50 % traded a minute ago: fill alone orders the column, so it trails every dormant curve.
    const traded = await curve("e45", "T50", 50, DAY);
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
    // holds no price, and T50, whose day holds two.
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
    await seedChainRead(admin, {
      coin_holder_history: [
        { coin_type: traded, checkpoint: 49_500, timestamp_ms: now - 5 * MINUTE, holders: 0 },
        { coin_type: traded, checkpoint: 49_501, timestamp_ms: now - 4 * MINUTE, holders: 6 },
        { coin_type: traded, checkpoint: 49_502, timestamp_ms: now - MINUTE, holders: 5 },
        { coin_type: traded, checkpoint: 99_999, timestamp_ms: now, holders: 42 },
        { coin_type: orbit, checkpoint: 49_502, timestamp_ms: now - MINUTE, holders: 41 },
        { coin_type: low[0]!, checkpoint: 49_502, timestamp_ms: now - MINUTE, holders: 1 },
        { coin_type: old, checkpoint: 49_503, timestamp_ms: now - MINUTE, holders: 249 },
        { coin_type: low[104]!, checkpoint: 49_503, timestamp_ms: now - MINUTE, holders: 250 },
      ],
    });
    const [page, withHistory, trending] = await Promise.all([
      appHome("?window=1h").then((response) => ok<AppHome>(response, "app-home")),
      appHome("?window=1h&live_metrics=1").then((response) => ok<AppHome>(response, "app-home")),
      discover("?sort=relevant&limit=50&live_metrics=1").then((response) => ok<HomeCoinsPage>(response, "home-coins-page")),
    ]);
    const launchRows = Object.values(withHistory.columns).flat();
    const counts = (symbol: string) => launchRows.find((coin) => coin.symbol === symbol)?.holder_baseline_5m;
    const orbitBaseline = { holders: 41, holders_at_start: 42, market_checkpoint: withHistory.as_of!.checkpoint, as_of_ms: now, valid_until_ms: now + 4 * MINUTE };
    assert.deepEqual(counts("T50"), { ...orbitBaseline, holders: 5, holders_at_start: 0, valid_until_ms: now + MINUTE });
    assert.deepEqual(counts("ORBIT"), orbitBaseline);
    const orbitTrending = trending.coins.find((coin) => coin.symbol === "ORBIT");
    assert.deepEqual(orbitTrending?.holder_baseline_5m, orbitBaseline);
    assert.equal(orbitTrending?.pool_key, launchRows.find((coin) => coin.symbol === "ORBIT")?.pool_key);
    assert.ok(orbitTrending?.pool_key?.startsWith("cetus:"));
    assert.equal(counts("LOW0"), undefined, "a recent initial count alone cannot establish the opening count");
    assert.deepEqual(launchRows.find((coin) => coin.symbol === "LOW0")?.holder_observation,
      { holders: 1, as_of_ms: now, market_checkpoint: withHistory.as_of!.checkpoint });
    assert.deepEqual(launchRows.find((coin) => coin.symbol === "LOW1")?.holder_observation,
      { holders: null, as_of_ms: now, market_checkpoint: withHistory.as_of!.checkpoint });
    assert.ok(Object.values(page.columns).flat().every((coin) => coin.holder_baseline_5m === undefined));
    assert.equal(page.window, "1h");
    const symbolsOf = (column: keyof AppHome["columns"]) => page.columns[column].map((coin) => coin.symbol);
    const full = ["READY", ...dormant.map((percent) => `D${percent}`), "T50"];
    assert.deepEqual(symbolsOf("graduating").slice(0, full.length), full);
    assert.deepEqual(page.columns.graduating.slice(0, full.length).map((coin) => coin.progress_bps), [10_000, ...dormant.map((percent) => percent * 100), 5_000]);
    assert.deepEqual(symbolsOf("new"), ["OLD48", ...Array.from({ length: APP_HOME_COLUMN_ROWS - 2 }, (_, i) => `LOW${i}`), "HALO"], "the raising presale keeps its place in a full lane");
    assert.deepEqual(symbolsOf("graduating"), full, "below 50% stays out of Bonding even with space left");
    const types = Object.values(page.columns).flat().map((coin) => coin.coin_type);
    assert.equal(new Set(types).size, types.length);
    assert.ok(page.columns.graduated.length > 0 && page.columns.graduated.every((coin) => coin.lifecycle === "migrated"), "Graduated holds migrated coins only");
    const row = (symbol: string) => page.columns.graduating.find((coin) => coin.symbol === symbol)!;
    assert.deepEqual(row("D95").links, { x: "https://x.com/d95", telegram: null, website: "https://d95.example/" });
    assert.deepEqual(row("D90").links, { x: "https://x.com/d90team", telegram: "https://t.me/d90chat", website: null });
    assert.deepEqual(row("D85").links, { x: null, telegram: null, website: null });
    // The creator line: the public member behind the wallet and the wallet's earlier launches; X counts are not read here.
    assert.deepEqual(row("D99").creator, { address: W.mayaA, callsign: "maya", x_handle: "maya", avatar_url: null, x_followers: null, launches: 2, graduated: 1 });
    assert.deepEqual(row("D95").creator, { address: W.mayaA, callsign: "maya", x_handle: "maya", avatar_url: null, x_followers: null, launches: 1, graduated: 1 }, "only launches before this coin count");
    assert.deepEqual(row("D80").creator, { address: W.priv, callsign: null, x_handle: null, avatar_url: null, x_followers: null, launches: 0, graduated: 0 }, "a private member's wallet is not named");
    assert.deepEqual(row("D75").creator, { address: W.late, callsign: null, x_handle: null, avatar_url: null, x_followers: null, launches: 0, graduated: 0 }, "a launch from before its member went public stays unnamed");
    assert.equal(row("D85").creator, null, "no indexed creator");
    assert.ok(page.columns.graduating.every((coin) => coin.pro_traders === undefined || coin.pro_traders === 0), "no pro trader holds a fixture curve");
    assert.equal(row("D99").last_trade_ms, now - 3 * HOUR, "the coin's latest trade, not the window's");
    assert.equal(row("D90").last_trade_ms, null);
    assert.equal(row("T50").last_trade_ms, now - MINUTE);
    assert.equal(page.columns.new[1]?.last_trade_ms, now - 10 * MINUTE);
    // Where the day has no line to draw, the row brings its last trading minutes, in its quote coin.
    assert.deepEqual(row("D95").past_line, { from_ms: pastFrom, to_ms: pastFrom + DAY, closes_bps: [5_000, 7_500, 10_000] });
    assert.deepEqual(row("D90").past_line, { from_ms: pastFrom + MINUTE, to_ms: pastFrom + 48 * MINUTE, closes_bps: Array(24).fill(10_000) }, "the newest 24 minutes with a price, dated by the newest of all");
    assert.deepEqual(row("D99").past_line, { from_ms: pastFrom, to_ms: pastFrom, closes_bps: [10_000] }, "it traded today, but its day holds no price");
    assert.deepEqual([row("T50").spark.length, row("T50").past_line], [2, undefined], "it traded today and its day has a line");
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
    const splitOf = (symbol: string) => split.columns.graduating.find((coin) => coin.symbol === symbol)?.curve_trades;
    assert.deepEqual([splitOf("T50"), splitOf("D85")], [{ buys: 1, sells: 1 }, undefined]);
    assert.ok(split.columns.graduated.every((coin) => coin.curve_trades === undefined));
    assert.ok(Object.values(page.columns).flat().every((coin) => coin.curve_trades === undefined), "nobody asked");
    // Every window reads; a window off the list is refused.
    assert.ok(Object.values(page.columns).flat().every((coin) => coin.activity.window === "1h"), "each row's activity is the page's window");
    for (const window of ["5m", "6h", "24h"]) {
      const other = appHomeSchema.parse(await ok<AppHome>(await appHome(`?window=${window}`), "app-home"));
      assert.equal(other.window, window);
      assert.ok(Object.values(other.columns).flat().every((coin) => coin.activity.window === window), `${window} rows carry ${window} activity`);
    }
    const filtered = await ok<AppHome>(await appHome("?window=24h&new_min_holders=250&new_age_minutes=120&graduating_min_holders=5&graduating_progress_bps=4000"), "app-home");
    assert.deepEqual(filtered.columns.new.map((coin) => coin.symbol), ["LOW104"], "server can find a match past New's original 100 candidates");
    assert.deepEqual(filtered.columns.graduating.map((coin) => coin.symbol), ["T50"]);
    const older = await ok<AppHome>(await appHome("?window=24h&new_min_holders=249"), "app-home");
    assert.deepEqual(older.columns.new.map((coin) => coin.symbol), ["OLD48", "LOW104"], "a month-old 48% curve leads even after filtering");
    const excluded = await ok<AppHome>(await appHome("?window=24h&new_min_holders=251&graduating_min_holders=42&graduating_progress_bps=4000"), "app-home");
    assert.deepEqual(excluded.columns.new, [], "a different filter key gets a different result");
    assert.deepEqual(excluded.columns.graduating, [], "the uncommitted count of 42 cannot match");
    const orbitCap = page.columns.graduated.find((coin) => coin.symbol === "ORBIT")?.market_cap_usd;
    assert.ok(orbitCap, "the terms supply fallback values ORBIT");
    const capMatch = await ok<AppHome>(await appHome(`?window=24h&graduated_min_cap=${orbitCap}&graduated_max_cap=${orbitCap}`), "app-home");
    assert.ok(capMatch.columns.graduated.some((coin) => coin.symbol === "ORBIT" && coin.market_cap_usd === orbitCap));
    const noRecentTrades = await ok<AppHome>(await appHome("?window=24h&graduated_trade_seconds=0"), "app-home");
    assert.deepEqual(noRecentTrades.columns.graduated, []);
    assert.equal((await appHome("?window=7d")).status, 400);
  }));

test("a presale is a Launches row: New, Bonding from half its target, Graduated once it trades, and off the lanes if it fails", { skip }, () =>
  withFixture(async ({ admin, appHome, now }) => {
    const place = async (row: Readonly<{ lifecycle?: string; raised?: string; end?: number }>, query = "?window=24h", { id, symbol } = HALO) => {
      const end = row.end ?? now + 2 * HOUR;
      await admin.query(
        "UPDATE blast_infra_fixture.presales SET lifecycle = $2, total_commitments = $3, start_ms = $4, end_ms = $5 WHERE presale_id = $1",
        [id, row.lifecycle ?? "open", row.raised ?? "170000000", end - DAY, end],
      );
      const page = await ok<AppHome>(await appHome(query), "app-home");
      const found = APP_HOME_COLUMNS.flatMap((column) => page.columns[column].filter((coin) => coin.symbol === symbol).map((coin) => ({ column, coin })));
      assert.ok(found.length <= 1, "one row at most");
      return found[0] && { column: found[0].column, progress: found[0].coin.progress_bps, raised: found[0].coin.sale?.raised, backers: found[0].coin.sale?.participants, price: found[0].coin.price_usd, volume: found[0].coin.volume_usd };
    };
    const raising = { backers: 3, price: null, volume: "0.00" };
    assert.deepEqual(await place({}), { ...raising, column: "new", progress: 17, raised: "170000000" });
    assert.deepEqual(await place({ raised: "50000000000" }), { ...raising, column: "graduating", progress: 5_000, raised: "50000000000" });
    assert.equal((await place({ raised: "50000000000" }, "?window=24h&graduating_progress_bps=6000")), undefined, "a lane filter reads the fill");
    assert.deepEqual(await place({ raised: "250000000000", end: now - MINUTE }), { ...raising, column: "graduating", progress: 10_000, raised: "250000000000" }, "past its end with its target reached, it waits for its pool");
    const waiting = { ...raising, column: "graduating", progress: 10_000, raised: "250000000000" };
    assert.deepEqual(await place({ lifecycle: "funded", raised: "250000000000", end: now - 3 * DAY }), waiting, "it waits for its pool however long ago it ended");
    assert.deepEqual(await place({ lifecycle: "funded", raised: "250000000000", end: now - HOUR }, "?window=5m"), waiting, "and whatever the window");
    assert.deepEqual(await place({ raised: "250000000000", end: now - 3 * DAY }), waiting, "also while the chain still calls it open");
    assert.equal(await place({ raised: "50000000000" }, "?window=24h&graduating_min_volume=1"), undefined, "commits are not trade volume");
    assert.equal(await place({ end: now - MINUTE }), undefined, "ended under its target");
    assert.equal(await place({ lifecycle: "cancelled" }), undefined);
    const orbit = { id: P.orbit, symbol: "ORBIT" };
    const ended = { raised: "250000000000", end: now - 2 * HOUR };
    assert.equal((await place({ ...ended, lifecycle: "funded" }, "?window=24h", orbit))?.column, "graduating");
    assert.equal((await place({ ...ended, lifecycle: "migrated" }, "?window=24h", orbit))?.column, "graduated", "its pool opened");
  }));

test("Home live metrics value only the selected indexed DEX pool", { skip }, () =>
  withFixture(async ({ admin, appHome, discover, now }) => {
    const orbit = coinOf(P.orbit, "ORBIT");
    const eman = coinOf(P.eman, "EMAN");
    const reservesAt = now - MINUTE;
    await admin.query(`INSERT INTO blast_infra_fixture.pool_reserves
      (coin_type, quote_type, presale_id, pool_id, venue, coin_reserve, quote_reserve, checkpoint, timestamp_ms)
      VALUES ($1, $2, $3, $4, 'cetus', '900000000000000', '45000000000', 49990, $5),
             ($6, $2, $7, $4, 'cetus', '900000000000000', '45000000000', 49990, $5)`,
    [orbit, QUOTE, P.orbit, hex("9001"), reservesAt, eman, P.eman]);
    const [page, trending, withoutLive] = await Promise.all([
      appHome("?window=24h&live_metrics=1").then((response) => ok<AppHome>(response, "app-home")),
      discover("?sort=relevant&limit=50&mobile_market=1&live_metrics=1").then((response) => ok<HomeCoinsPage>(response, "home-coins-page")),
      discover("?sort=relevant&limit=50&mobile_market=1").then((response) => ok<HomeCoinsPage>(response, "home-coins-page")),
    ]);
    const pool = { chain: "sui", pool_key: `cetus:${hex("9001")}`, usd: "90000", reserves_as_of_ms: reservesAt };
    for (const rows of [page.columns.graduated, trending.coins]) {
      assert.deepEqual(rows.find((row) => row.coin_type === orbit)?.pool_liquidity, pool);
      const bluefin = rows.find((row) => row.coin_type === eman);
      assert.equal(bluefin?.venue, "bluefin");
      assert.equal(bluefin?.pool_liquidity, undefined);
    }
    assert.ok(withoutLive.coins.some((row) => row.coin_type === orbit));
    assert.ok(withoutLive.coins.every((row) => row.pool_liquidity === undefined));
  }));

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
