import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import { readPriceOpens } from "@blast/server/modules/social/prices/opens.ts";
import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { seedChainRead, type ChainActivityRow, type ChainPresaleRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { advanceWatermark, urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PresaleTerms, PresaleTermsReader } from "@blast/core/modules/presale/terms/index.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialConfigReader } from "@blast/core/modules/social/config/reader.ts";
import { HOME_CHART_TRADES_MAX } from "@blast/core/modules/social/contracts/coin-market.ts";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { readHomeMarket } from "@blast/server/modules/social/home/market.ts";
import { homeMarketReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import type { HomeChartTradesPage, HomeCoinMarket, HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { HOLDER_WHYS_PLAIN_SQL, HOLDER_WHYS_SQL, ACCOUNT_WALLETS_SQL, CONSENT_SQL, readHomeHolders } from "@blast/server/modules/social/home/holders.ts";
import { createSocialHomeRoutes } from "@blast/server/modules/social/home/route.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";
import { installRuntimeConfig } from "../../../../test/fixtures/config/runtime-config.ts";
import { readHomeTerms } from "./runtime.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { shortAddress } from "@blast/core/lib/format.ts";

/**
 * Redesign data gaps 1, 2, 3, 7, 8 and 10 over a disposable database with
 * the fixture `chain_read_v1`. One migrated sale, ORBIT, trades over the last
 * day: maya (two wallets, sharing her portfolio) claimed and trades, leo
 * (named, keeping his portfolio private) buys, an anonymous wallet buys big,
 * one trade sits past the watermark and one in the future. Its price history
 * gives each window an opening price except 5m's search hour, and two
 * vesting schedules hold part of its supply. The public routes read as
 * `blast_replica`, the viewer's as `blast_web` through the kit, as in
 * production; every answer is checked against its published schema.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-coin-market-app";
const PEPPER = "social-coin-market-fixture-pepper-0123456789";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const validator = createSocialValidator();
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 8, statementTimeoutMs: 10_000 };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const QUOTE = `${hex("dba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7")}::usdc::USDC`;
const ORBIT_ID = hex("0b17");
const ORBIT = `${ORBIT_ID}::coin::ORBIT`;
const POOL_ID = hex("9001");
const W = { mayaA: hex("aa01"), mayaB: hex("aa02"), leo: hex("aa03"), anon: hex("bb01") } as const;
const A = { maya: uuid(1), leo: uuid(2) } as const;
const did = (callsign: string) => `did:privy:market-${callsign}`;

function bearer(subject: string): string {
  const now = Math.floor(Date.now() / 1_000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: now + 3_600, iat: now - 60, iss: "privy.io", sid: "s-1", sub: subject });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `Bearer ${header}.${payload}.${signature.toString("base64url")}`;
}

const presale: ChainPresaleRow = {
  presale_id: ORBIT_ID, sale_token: ORBIT, quote_type: QUOTE, sale_symbol: "ORBIT", sale_name: "Orbit",
  sale_icon_url: "https://cdn.blast.fun/ORBIT.png", sale_decimals: 9, quote_symbol: "USDC", quote_decimals: 6, lifecycle: "migrated",
  start_ms: 0, end_ms: 0, raise_target: "100000000000", min_commitment: "10000000", wallet_cap: null, total_commitments: "100000000000",
  participants: 0, venue: "cetus", pool_id: POOL_ID, updated_checkpoint: 1,
};

let checkpoint = 60_000;
function row(kind: string, actor: string, at: number, extra: Partial<ChainActivityRow> = {}): ChainActivityRow {
  checkpoint += 1;
  const trade = kind.startsWith("trade");
  return {
    checkpoint, tx_slot: 0, event_slot: trade ? 1 : 0, part: 0, timestamp_ms: at, digest: `Mk${checkpoint}`.padEnd(44, "5"), kind,
    product: trade ? "market" : "presale", actor, tx_sender: actor, presale_id: ORBIT_ID, coin_type: ORBIT,
    quote_type: QUOTE, quote_amount: "0", coin_amount: null, quote_refund: null, usd_value: null, usd_price_as_of_ms: null,
    venue: trade ? "cetus" : null, participants_after: null, total_commitments_after: null, ...extra,
  };
}
/** A trade of `dollars` USDC for 25 tokens a dollar (null `usd` leaves it unpriced). */
const trade = (side: "buy" | "sell", actor: string, dollars: number, at: number, usd: string | null = dollars.toFixed(2)) =>
  row(`trade_${side}`, actor, at, { quote_amount: String(dollars * 1_000_000), coin_amount: String(dollars * 25 * 1_000_000_000), usd_value: usd });

const terms: PresaleTermsReader = async (presaleId) => (presaleId === ORBIT_ID ? { presaleId, supply: { total: "1000000000000000000" }, burnable: false } as unknown as PresaleTerms : null);

type Fixture = Readonly<{
  replica: ReadableDatabase;
  now: number;
  admin: ReturnType<typeof createPool>;
  activity: readonly ChainActivityRow[];
  market(query: string, trades?: boolean): Promise<Response>;
  holders(query: string, trades?: boolean): Promise<Response>;
  setNow(ms: number): void;
  cachedMarket(query: string): Promise<Response>;
  cachedHolders(query: string): Promise<Response>;
  holdersSql(query: string): Promise<readonly { sql: string; params: readonly unknown[] }[]>;
  scansOf(statements: readonly { sql: string; params: readonly unknown[] }[], relation: string): Promise<number>;
  trades(query: string, shown?: boolean): Promise<Response>;
  mine(callsign: string | null, query: string): Promise<Response>;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>, termsSource: PresaleTermsReader = terms, now = Date.now()): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  let routeNow = now;
  checkpoint = 60_000;
  const rows: ChainActivityRow[] = [
    // Maya's own history: a commit and its claim (1,000 tokens for $40), then trades on both wallets.
    row("presale_commit", W.mayaA, now - 3 * DAY, { quote_amount: "40000000", usd_value: "40.00" }),
    row("presale_claim", W.mayaA, now - 2 * DAY, { coin_amount: "1000000000000", quote_refund: "0" }),
    trade("buy", W.mayaA, 20, now - 20 * HOUR),
    trade("sell", W.mayaB, 10, now - 3 * HOUR),
    trade("buy", W.mayaB, 4, now - 2 * MINUTE),
    // Leo: named, private portfolio; two buys inside the hour, one unpriced.
    trade("buy", W.leo, 8, now - 50 * MINUTE),
    trade("buy", W.leo, 2, now - 40 * MINUTE, null),
    // An anonymous whale: one big buy and one big sell, the sell older than a day.
    trade("buy", W.anon, 1_500, now - 90 * MINUTE),
    trade("sell", W.anon, 2_000, now - 25 * HOUR),
  ];
  const marketCheckpoint = checkpoint;
  // Past the watermark (not committed yet) and in the future: never counted.
  rows.push(trade("buy", W.anon, 7_777, now - MINUTE), trade("buy", W.anon, 9_999, now + 5 * MINUTE));
  const bucket = (ms: number) => Math.floor(ms / 300_000) * 300_000;
  await seedChainRead(admin, {
    presales: [presale],
    presale_lifecycle: [{ presale_id: ORBIT_ID, state: "migrated", digest: "Mg1".padEnd(44, "4"), timestamp_ms: now - 2 * DAY, checkpoint: 40_002 }],
    prices: [
      { coin_type: QUOTE, usd_price: "1", as_of_ms: now, source: "pyth" },
      { coin_type: ORBIT, usd_price: "0.05", as_of_ms: now - 10_000, source: "pool" },
    ],
    // The opening prices: 24h 0.04, 4h 0.045, 1h 0.0525; none in the hour before the 5m window opens.
    price_history: [
      { coin_type: ORBIT, resolution: "5m", bucket_ms: bucket(now - DAY - 10 * MINUTE), usd_price: "0.04", as_of_ms: bucket(now - DAY - 10 * MINUTE) + MINUTE, source: "pool" },
      { coin_type: ORBIT, resolution: "5m", bucket_ms: bucket(now - 4 * HOUR - 10 * MINUTE), usd_price: "0.045", as_of_ms: bucket(now - 4 * HOUR - 10 * MINUTE) + MINUTE, source: "pool" },
      { coin_type: ORBIT, resolution: "5m", bucket_ms: bucket(now - 90 * MINUTE), usd_price: "0.0525", as_of_ms: bucket(now - 90 * MINUTE) + MINUTE, source: "pool" },
    ],
    coin_balances: [
      { coin_type: ORBIT, owner: W.mayaA, balance: "1000000000000", updated_checkpoint: 50_000 },
      { coin_type: ORBIT, owner: W.mayaB, balance: "350000000000", updated_checkpoint: 50_000 },
      { coin_type: ORBIT, owner: W.leo, balance: "250000000000", updated_checkpoint: 50_000 },
      { coin_type: ORBIT, owner: W.anon, balance: "37500000000000", updated_checkpoint: 50_000 },
      { coin_type: ORBIT, owner: POOL_ID, balance: "900000000000000", updated_checkpoint: 50_000 },
    ],
    vesting_schedules: [
      { schedule_id: hex("7e1"), presale_id: ORBIT_ID, beneficiary: hex("7ea1"), total: "100000000000000000", claimed: "25000000000000000", start_ms: now - 30 * DAY, cliff_ms: "0", end_ms: String(now + 300 * DAY) },
      { schedule_id: hex("7e2"), presale_id: ORBIT_ID, beneficiary: hex("7ea2"), total: "999", claimed: "0", start_ms: now - 30 * DAY, cliff_ms: "0", end_ms: String(now + DAY), asset: "quote" },
    ],
    // The pool: 900,000 ORBIT and 45,000 USDC, set by a swap that committed after the read's bounds
    // (the replica moved on between its statements): the row is the pool's latest, still served.
    pool_reserves: [{
      coin_type: ORBIT, quote_type: QUOTE, presale_id: ORBIT_ID, pool_id: POOL_ID, venue: "cetus",
      coin_reserve: "900000000000000", quote_reserve: "45000000000", checkpoint: marketCheckpoint + 1, timestamp_ms: now - 2 * MINUTE,
    }],
    activity: rows,
  });
  await admin.query(advanceWatermark(marketCheckpoint, 0, "market"));
  await admin.query(advanceWatermark(marketCheckpoint, 0, "presale"));
  const since = new Date(now - 400 * DAY).toISOString();
  for (const [callsign, id, wallets] of [["maya", A.maya, [W.mayaA, W.mayaB]], ["leo", A.leo, [W.leo]]] as const) {
    await admin.query(
      `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at)
       VALUES ($1, $2, $3, $4, $5, $3, 'public', $6, $6)`,
      [id, did(callsign), callsign, `Name ${callsign}`, `x-${callsign}`, since],
    );
    for (const wallet of wallets) await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, $3)", [wallet, id, since]);
  }
  await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [A.maya]);
  // Accounts are born with a visible portfolio since 0211; Leo's is hidden in SQL to keep the read gate covered.
  await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [A.leo]);

  const replicaPool = createRuntimePool(urlAs(database.url, "blast_replica"), POOL, "social-market-replica");
  const webPool = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "social-market-web");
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
    const common = { database: () => replica, ledgerDatabase: () => autocommitReader(webPool, "social"), wallets: accounts, config: reader.getSocialConfig, now: () => routeNow, terms: termsSource };
    const all = createSocialHomeRoutes({ ...common, kit: kitWith(true) });
    const hidden = createSocialHomeRoutes({ ...common, kit: kitWith(false) });
    /* The production runtime gives HOLDERS a 10 s in-process cache. Without one here the cache key
       is never exercised, so a key that forgets a parameter reads as correct however carefully. */
    const cached = createSocialHomeRoutes({ ...common, kit: kitWith(true), caches: { market: createReadCache<HomeCoinMarket>(10_000, 128), holders: createReadCache<HomeHoldersPage>(10_000, 128) } });
    /* A reader that records the SQL it is handed. The response is identical whichever why shape ran,
       so no assertion on the body can tell them apart: forcing the flagged shape on every read left
       both suites green. Only the statement itself shows which one the read chose. */
    const sqlSeen: { sql: string; params: readonly unknown[] }[] = [];
    const recording = (target: ReadableDatabase) => new Proxy(target, {
      get(inner, key, receiver) {
        if (key !== "read") {
          const value = Reflect.get(inner, key, receiver) as unknown;
          return typeof value === "function" ? value.bind(inner) : value;
        }
        return (sql: string, params?: readonly unknown[]) => {
          sqlSeen.push({ sql, params: params ?? [] });
          return inner.read(sql, params as never);
        };
      },
    });
    /* Both handles record into one list, rather than the second being counted. Counting the
       handle counts acquisitions, not reads: taking it once when the routes are built
       (`const ledger = ledgerDatabase()`) left the counter at zero for every later read. A
       statement is what matters, so record statements from either handle and let the one content
       guard below judge them all. */
    const recorded = createSocialHomeRoutes({
      ...common,
      kit: kitWith(true),
      database: () => recording(replica),
      ledgerDatabase: () => recording(autocommitReader(webPool, "social")),
    });
    const get = (path: string, headers: Record<string, string> = {}) => new Request(`${ORIGIN}${path}`, { headers: { "x-forwarded-for": "203.0.113.9", ...headers } });
    await run({
      replica,
      setNow(ms) { routeNow = ms; },
      now,
      admin,
      activity: rows,
      market: (query, trades = true) => (trades ? all : hidden).MARKET(get(`/api/social/home/market${query}`), testClient()),
      holders: (query, trades = true) => (trades ? all : hidden).HOLDERS(get(`/api/social/home/holders${query}`), testClient()),
      cachedMarket: (query) => cached.MARKET(get(`/api/social/home/market${query}`), testClient()),
      cachedHolders: (query) => cached.HOLDERS(get(`/api/social/home/holders${query}`), testClient()),
      /*
       * Runs the recorded statements and asks the server what they touched, rather than reading
       * their text or their plan. `pg_stat_xact_user_tables` reports the current transaction's own
       * scan counts immediately, with none of the cross-backend flush delay of
       * `pg_stat_user_tables`, and it counts a scan however the statement reached the table: an
       * upper-cased name, a view, a SQL or plpgsql function, or dynamic SQL inside a built-in like
       * `query_to_xml`. The plan does not show any of the last three -- a function body is not
       * inlined when it holds a subquery, and dynamic SQL is a string until it runs.
       *
       * Rolled back, so nothing a statement did survives into the next assertion.
       */
      scansOf: async (statements, relation) => {
        /* One connection, not the pool: `pool.query` takes a fresh checkout per call, so BEGIN,
           the replays, the stat read and ROLLBACK could land on different backends, and the stat
           read would then see none of the scans. It happens to work on an idle pool, which is
           exactly the kind of accident this file exists to not rely on. */
        const client = await admin.connect();
        try {
          await client.query("BEGIN");
          for (const statement of statements) {
            await client.query(statement.sql, [...statement.params]);
          }
          /* coalesce on idx_scan itself: it is NULL for a table with no index, and NULL would make
             the sum read 0 -- the positive control would catch that, but loudly rather than never. */
          const counted = await client.query(
            "SELECT coalesce(sum(seq_scan + coalesce(idx_scan, 0)), 0)::int AS n FROM pg_stat_xact_user_tables WHERE relname = $1",
            [relation],
          );
          return Number((counted.rows[0] as { n: number }).n);
        } finally {
          await client.query("ROLLBACK").catch(() => undefined);
          client.release();
        }
      },
      holdersSql: async (query) => {
        sqlSeen.length = 0;
        const response = await recorded.HOLDERS(get(`/api/social/home/holders${query}`), testClient());
        assert.equal(response.status, 200, await response.clone().text());
        return [...sqlSeen];
      },
      trades: (query, shown = true) => (shown ? all : hidden).TRADES(get(`/api/social/home/trades${query}`), testClient()),
      mine: (callsign, query) => all.MY_TRADES(get(`/api/social/me/home/trades${query}`, { origin: ORIGIN, ...(callsign ? { authorization: bearer(did(callsign)) } : {}) }), testClient()),
    });
  } finally {
    await Promise.all([admin.end(), replicaPool.end(), webPool.end()]);
    await database.drop();
  }
}

async function ok<T>(response: Response, schema: Parameters<typeof validator.validate>[0], cache = "public, s-maxage=10, stale-while-revalidate=20"): Promise<T> {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(validator.validate(schema, body).errors, []);
  assert.equal(response.headers.get("cache-control"), cache);
  return body as T;
}

const coin = `?coin=${encodeURIComponent(ORBIT)}`;

const CURVE = `${hex("c0de")}::coin::CURVE`;
const CURVE_POOL = `blast_curve:${hex("c701")}`;

/** CURVE: a coin launched on a bonding curve that is still filling, no sale anywhere. */
async function launchCurve(admin: Fixture["admin"], now: number, launcher: string, creator = launcher): Promise<void> {
  await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals) VALUES ($1,'CURVE','CURVE',9),($2,'USDC','USDC',6) ON CONFLICT DO NOTHING", [CURVE, QUOTE]);
  await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
    VALUES ($1,'blast_curve',$2,$3,'live',41000,$4,'7000000000',$5)`, [CURVE_POOL, CURVE, QUOTE, now - DAY, { graduation_target: "8000000000" }]);
  await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
    VALUES ($1,9,$2,$3,'{}',$4,41000,$5,1000000000000,0)`, [CURVE, launcher, creator, CURVE_POOL, now - DAY]);
}

/** CURVE graduates: its curve is done and the coin has a launch vault. */
async function graduateCurve(admin: Fixture["admin"]): Promise<void> {
  await admin.query("UPDATE pools SET lifecycle = 'migrated' WHERE pool_key = $1", [CURVE_POOL]);
  await admin.query(`INSERT INTO blast_infra_fixture.vaults
    (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
    VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,42000,0)`, [hex("fa01"), CURVE, `${hex("f")}::cetus::Venue`, QUOTE]);
}

/** Drop the trades past the market watermark: the replica's commits after a read took its bounds. */
const settle = (admin: Fixture["admin"]) =>
  admin.query("DELETE FROM blast_infra_fixture.activity WHERE checkpoint > (SELECT checkpoint_hi_inclusive FROM watermarks WHERE pipeline = 'market')");
/** A trade on CURVE's own curve: no sale, at its event's slot. */
const onCurve = (at: number, side: "buy" | "sell", actor: string, dollars: number, checkpoint: number, extra: Partial<ChainActivityRow> = {}): ChainActivityRow =>
  ({ ...trade(side, actor, dollars, at), checkpoint, coin_type: CURVE, presale_id: null, venue: "blast_curve", ...extra });
/** A trade of CURVE on another venue, read from the transaction's balance changes. */
const offCurve = (...args: Parameters<typeof onCurve>): ChainActivityRow => ({ ...onCurve(...args), event_slot: 4_294_967_295, venue: "cetus" });

test("a public curve keeps its market windows and public and private chart trades through graduation", { skip }, () =>
  withFixture(async ({ admin, now, market, trades, mine }) => {
    await launchCurve(admin, now, hex("de02"));
    const bucket = Math.floor((now - 4 * HOUR - 10 * MINUTE) / 300_000) * 300_000;
    await seedChainRead(admin, {
      prices: [{ coin_type: CURVE, usd_price: "0.05", as_of_ms: now - 10_000, source: "pool" }],
      price_history: [{ coin_type: CURVE, resolution: "5m", bucket_ms: bucket, usd_price: "0.04", as_of_ms: bucket + MINUTE, source: "pool" }],
      activity: [
        onCurve(now - 2 * MINUTE, "buy", W.mayaA, 20, 57_000),
        onCurve(now - MINUTE, "sell", W.anon, 1_500, 57_001),
      ],
    });
    const query = `?coin=${encodeURIComponent(CURVE)}`;
    const span = `${query}&from_ms=${now - HOUR}&to_ms=${now}`;
    const check = async (afterPoolBuy = false) => {
      const answer = await ok<HomeCoinMarket>(await market(query), "home-coin-market");
      assert.deepEqual([answer.coin_type, answer.presale_id, answer.quote.symbol, answer.price_usd], [CURVE, null, "USDC", "0.05"]);
      assert.equal(answer.windows["4h"].change_bps, 2500);
      const recent = answer.windows["5m"];
      assert.deepEqual([recent.buys, recent.sells, recent.bought_usd, recent.sold_usd, recent.change_bps], [afterPoolBuy ? 2 : 1, 1, afterPoolBuy ? "1220.00" : "20.00", "1500.00", null]);
      const latest = afterPoolBuy ? ["1200.00"] : [];
      const big = await ok<HomeChartTradesPage>(await trades(span), "home-chart-trades-page");
      assert.deepEqual(big.trades.map((fill) => fill.usd), [...latest, "1500.00"]);
      const own = await ok<HomeChartTradesPage>(await mine("maya", span), "home-chart-trades-page", "private, no-store");
      assert.deepEqual(own.trades.map((fill) => fill.usd), [...latest, "20.00"]);
    };
    const setLifecycle = (state: string) => admin.query("UPDATE pools SET lifecycle = $2 WHERE pool_key = $1", [CURVE_POOL, state]);
    await setLifecycle("opening_round");
    assert.equal((await market(query)).status, 404);
    assert.equal((await trades(span)).status, 404);
    await setLifecycle("live");
    await check();
    await setLifecycle("migration_ready");
    await check();
    await graduateCurve(admin);
    await seedChainRead(admin, { activity: [offCurve(now - 15_000, "buy", W.mayaA, 1_200, 57_002)] });
    await check(true);
    const tracked = `?coin=${encodeURIComponent(trackedPoolCoins()[0]!.coinType)}`;
    assert.equal((await market(tracked)).status, 404);
    assert.equal((await trades(`${tracked}&from_ms=${now - HOUR}&to_ms=${now}`)).status, 404);
  }));

test("chart returns are opt-in, use the cutoff price and leave daily pressure unchanged", { skip }, () =>
  withFixture(async ({ admin, now, market, cachedMarket }) => {
    const returns = `${coin}&returns=1`;
    assert.equal((await (await market(returns)).json()).change_7d_bps, null);
    const cutoff = now - 7 * DAY;
    const bucket = Math.floor(cutoff / (5 * MINUTE)) * 5 * MINUTE;
    const first = bucket - DAY + MINUTE;
    await seedChainRead(admin, { activity: [{ ...trade("buy", W.mayaA, 10, first), checkpoint: 40_010 }], price_history: [
      { coin_type: ORBIT, resolution: "5m", bucket_ms: bucket - DAY, usd_price: "0.02", as_of_ms: bucket - DAY + MINUTE, source: "pool" },
      { coin_type: ORBIT, resolution: "5m", bucket_ms: bucket + 7 * DAY - 6 * HOUR - 5 * MINUTE, usd_price: "0.025", as_of_ms: bucket + 7 * DAY - 6 * HOUR - MINUTE, source: "pool" },
      { coin_type: ORBIT, resolution: "5m", bucket_ms: bucket - 5 * MINUTE, usd_price: "0.04", as_of_ms: bucket - MINUTE, source: "pool" },
      { coin_type: ORBIT, resolution: "5m", bucket_ms: Math.floor((cutoff + 1) / (5 * MINUTE)) * 5 * MINUTE, usd_price: "0.06", as_of_ms: cutoff + 1, source: "pool" },
    ] });
    const normal = await (await cachedMarket(coin)).json();
    const extended = await cachedMarket(returns);
    assert.equal(extended.status, 200);
    const { open_6h_usd, open_7d_usd, launch_usd, change_6h_bps, change_7d_bps, change_launch_bps, ...rest } = await extended.json();
    assert.deepEqual([open_6h_usd, open_7d_usd, launch_usd], ["0.025", "0.04", "0.02"]);
    assert.equal("launch_usd" in normal, false);
    assert.equal(change_6h_bps, 10000);
    assert.equal(change_7d_bps, 2500);
    assert.equal(change_launch_bps, 15000);
    assert.deepEqual(rest.windows, normal.windows);
    assert.equal("change_7d_bps" in await (await cachedMarket(coin)).json(), false);
  }));

test("old curve returns use stamped trades before the cutoff even after short-lived closes expire", { skip }, () =>
  withFixture(async ({ admin, now, market, replica }) => {
    const returns = `${coin}&returns=1`;
    const first = now - 23 * DAY;
    const prior = now - 9 * DAY;
    const after = now - 7 * DAY + 1;
    const stamps = [first - DAY, first, prior, after];
    await seedChainRead(admin, { activity: stamps.map((at, i) => ({
      ...trade("buy", W.mayaA, 10, at), checkpoint: i === 0 ? 80_000 : 40_010 + i,
    })) });
    await seedChainRead(admin, { activity: [
      { ...trade("buy", W.mayaA, 10, first - HOUR, null), checkpoint: 40_004 },
      { ...trade("sell", W.mayaA, 10, prior + HOUR, null), checkpoint: 40_019 },
    ] });
    const empty = await (await market(returns)).json();
    assert.deepEqual([empty.launch_usd, empty.open_7d_usd], [null, null]);
    for (const [i, stamp] of stamps.entries()) {
      await admin.query("INSERT INTO blast_infra_fixture.native_coin_prices VALUES ($1, $2, $3, $2)", [ORBIT, stamp, ["0.9", "0.01", "0.025", "0.7"][i]]);
    }
    const answer = await (await market(returns)).json();
    assert.deepEqual([answer.launch_usd, answer.open_7d_usd], ["0.01", "0.025"]);
    assert.equal((await readPriceOpens(replica, ORBIT, now, 80_000))["7d"], "0.025", "the coin page's week opens on the same trade");
    assert.deepEqual([answer.change_launch_bps, answer.change_7d_bps], [40000, 10000]);
    await seedChainRead(admin, { activity: [
      { ...trade("buy", W.mayaB, 10, first), checkpoint: 40_014 },
      { ...trade("buy", W.mayaB, 10, prior), checkpoint: 80_001 },
    ] });
    await seedChainRead(admin, { price_history: [{
      coin_type: ORBIT, resolution: "5m", bucket_ms: Math.floor(first / 300_000) * 300_000, usd_price: "0.02", as_of_ms: first, source: "pool",
    }] });
    const ambiguous = await (await market(returns)).json();
    assert.deepEqual([ambiguous.launch_usd, ambiguous.open_7d_usd], [null, null]);
  }));

test("gaps 1, 2, 8, 10: each window's opening price and move, per-side pressure, FDV, market cap and liquidity", { skip }, () =>
  withFixture(async ({ market, now }) => {
    const answer = await ok<HomeCoinMarket>(await market(coin), "home-coin-market");
    assert.deepEqual([answer.price_usd, answer.presale_id, answer.quote.symbol], ["0.05", ORBIT_ID, "USDC"]);
    const day = answer.windows["24h"];
    assert.deepEqual([day.open_usd, day.change_bps, day.change_usd], ["0.04", 2500, "0.01"]);
    assert.deepEqual([answer.windows["4h"].open_usd, answer.windows["4h"].change_bps, answer.windows["4h"].change_usd], ["0.045", 1111, "0.005"]);
    assert.deepEqual([answer.windows["1h"].change_bps, answer.windows["1h"].change_usd], [-476, "-0.0025"]);
    assert.deepEqual([answer.windows["5m"].open_usd, answer.windows["5m"].change_bps, answer.windows["5m"].change_usd], [null, null, null], "no price in the search hour: no move");
    // 24h: buys maya 20 + 4, leo 8 + 2 (unpriced), anon 1,500; sells maya 10. Past the watermark, the future and >24h are out.
    assert.deepEqual(
      [day.buys, day.sells, day.bought_atoms, day.sold_atoms, day.bought_usd, day.sold_usd, day.unpriced_buys, day.unpriced_sells, day.buyers, day.sellers],
      [5, 1, "1534000000", "10000000", "1532.00", "10.00", 1, 0, 4, 1],
    );
    const hour = answer.windows["1h"];
    assert.deepEqual([hour.buys, hour.sells, hour.buyers, hour.sellers, hour.bought_usd, hour.unpriced_buys], [3, 0, 2, 0, "12.00", 1]);
    assert.deepEqual([answer.windows["5m"].buys, answer.windows["5m"].sellers, answer.windows["5m"].sold_usd], [1, 0, null]);
    // 1e9 tokens, 7.5e7 of them still vesting (the quote schedule does not count): cap 0.05 × 9.25e8.
    assert.deepEqual(answer.supply, { total: "1000000000000000000", escrowed: "75000000000000000", circulating: "925000000000000000" });
    assert.deepEqual([answer.fdv_usd, answer.market_cap_usd], ["50000000.00", "46250000.00"]);
    // Liquidity: 900,000 ORBIT at $0.05 and 45,000 USDC at $1.
    assert.deepEqual(answer.pool, { id: POOL_ID, venue: "cetus", coin_atoms: "900000000000000", quote_atoms: "45000000000", as_of_ms: now - 2 * MINUTE });
    assert.equal(answer.liquidity_usd, "90000.00");
    // Trading hidden: no trade counts, the price and supply stay.
    const quiet = await ok<HomeCoinMarket>(await market(coin, false), "home-coin-market");
    assert.deepEqual([quiet.windows["24h"].buys, quiet.windows["24h"].sells, quiet.market_cap_usd], [0, 0, "46250000.00"]);
    const missing = await market(`?coin=${encodeURIComponent(`${hex("dead")}::coin::NOPE`)}`);
    assert.equal(missing.status, 404);
    assert.equal((await market("?coin=nope")).status, 400);
  }));

// Fails if a tab that did not ask gets a key it refuses, or if the price is not the exact text the pool's candles carry.
test("pool_price=1 adds the pool's own price in raw atoms; without it the pool keeps its shape", { skip }, () =>
  withFixture(async ({ admin, cachedMarket, market }) => {
    const pool = async (query: string, read = market) => homeMarketReadSchema.parse(await (await read(query)).json()).pool!;
    const plain = await pool(coin);
    assert.ok(!("price" in plain));
    assert.ok(!("price" in await pool(`${coin}&pool_price=0`)));
    const asked = `${coin}&pool_price=1`;
    assert.deepEqual(await pool(asked), { ...plain, price: null }, "no price is known for the pool");

    // blast-infra publishes whole-coin prices: 10^(9 - 6) times the raw one, every digit of it kept.
    const raw = "0.000050123456789012345678901234567891";
    await admin.query("INSERT INTO blast_infra_fixture.presale_pool_prices VALUES ($1, $2, $3, 'USDC', trim_scale($4::numeric * '1e3'::numeric), 1)", [ORBIT_ID, ORBIT, QUOTE, raw]);
    assert.deepEqual(await pool(asked), { ...plain, price: raw });
    assert.deepEqual(await pool(`${asked}&returns=1`), { ...plain, price: raw });
    assert.ok(!("price" in await pool(coin)));
    // The two answers never share a cache entry.
    assert.ok(!("price" in await pool(coin, cachedMarket)));
    assert.equal((await pool(asked, cachedMarket)).price, raw);
    assert.ok(!("price" in await pool(coin, cachedMarket)));

    await admin.query("UPDATE blast_infra_fixture.presale_pool_prices SET price_quote = 2500");
    assert.equal((await pool(asked)).price, "2.5", "no trailing zeros");
    await admin.query("UPDATE blast_infra_fixture.presale_pool_prices SET quote_type = 'other'");
    assert.equal((await pool(asked)).price, null, "a price in another coin is not this pool's");
  }));

// Two statements see two moments: a swap between them would pair an old price with newer reserves, and orders would trust it.
test("pool_price=1 reads the price and the reserves in one statement, of one pool", { skip }, () =>
  withFixture(async ({ admin, now, market, replica }) => {
    for (const returns of [false, true]) {
      const statements: string[] = [];
      const recording: ReadableDatabase = { ...replica, read: (sql, params) => {
        statements.push(sql);
        return replica.read(sql, params);
      } };
      await readHomeMarket(recording, ORBIT, { nowMs: now, terms, hiddenKinds: [], returns, poolPrice: true });
      const priced = statements.filter((sql) => sql.includes("presale_pool_prices"));
      assert.equal(priced.length, 1);
      assert.deepEqual(statements.filter((sql) => sql.includes("pool_reserves")), priced);
      // A tab that does not ask costs the database nothing more.
      statements.length = 0;
      await readHomeMarket(recording, ORBIT, { nowMs: now, terms, hiddenKinds: [], returns });
      assert.ok(statements.length > 0 && statements.every((sql) => !sql.includes("presale_pool_prices")));
    }
    // The reserves are another pool's, not the sale's: its price says nothing about them.
    await admin.query("INSERT INTO blast_infra_fixture.presale_pool_prices VALUES ($1, $2, $3, 'USDC', 50, 1)", [ORBIT_ID, ORBIT, QUOTE]);
    await admin.query("UPDATE blast_infra_fixture.pool_reserves SET presale_id = 'other'");
    assert.equal((await (await market(`${coin}&pool_price=1`)).json()).pool.price, null);
  }));

test("burnable presale FDV uses the indexed supply after a burn", { skip }, async () => {
  let termsReads = 0;
  await withFixture(async ({ admin, market }) => {
    const pending = await ok<HomeCoinMarket>(await market(coin), "home-coin-market");
    assert.equal(pending.fdv_usd, null, "The terms only record the original supply");

    await admin.query("INSERT INTO presale_coin_metadata (coin_type, total_supply) VALUES ($1, $2)", [ORBIT, "800000000000000000"]);
    const observed = await ok<HomeCoinMarket>(await market(coin), "home-coin-market");
    assert.deepEqual([observed.supply?.total, observed.fdv_usd, observed.market_cap_usd], ["800000000000000000", "40000000.00", "36250000.00"]);
    assert.equal(termsReads, 1, "Only the read without indexed supply needs terms");
  }, async (id, signal) => {
    termsReads += 1;
    const fixed = await terms(id, signal);
    return fixed && { ...fixed, burnable: true };
  });
});

test("gap 3: every holder carries its basis by the portfolio's rule; a holder is named only when its account shares its portfolio", { skip }, () =>
  withFixture(async ({ admin, now, holders, replica }) => {
    // The whale traded past the watermark: committed after the read took its bounds, so its balance and ledger may disagree.
    const racing = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(racing.holders.filter((holder) => holder.actor.type === "address" && holder.actor.address === W.anon).map((holder) => [holder.basis_usd, holder.basis_complete]), [[null, false]]);
    await settle(admin);
    const page = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    const byKey = new Map(page.holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, holder]));
    assert.deepEqual([...byKey.keys()], [W.anon, "maya", W.leo], "largest first, maya's two wallets one holder, the pool left out");
    // Maya: 1,000 claimed for $40, +500 for $20 (1,500 for $60), −250 sold at average ($50 left), +100 for $4: 1,350 held for $54.
    const maya = byKey.get("maya")!;
    assert.deepEqual([maya.balance, maya.basis_usd, maya.basis_complete, maya.value_usd, maya.average_entry_usd], ["1350000000000", "54.00", true, "67.50", "0.04"]);
    assert.deepEqual([maya.pnl_usd, maya.pnl_multiple], ["13.50", "1.2500"]);
    // Leo keeps his portfolio private: his wallet is an unnamed holder. One of his buys is unpriced, so the $8 he
    // paid is a partial basis and nothing is derived from it.
    const leo = byKey.get(W.leo)!;
    assert.deepEqual([leo.basis_usd, leo.basis_complete, leo.pnl_usd, leo.average_entry_usd, leo.why], ["8.00", false, null, null, null]);
    assert.equal(leo.value_usd, "12.50", "his balance's value is public");
    // The anonymous wallet: chain data, answered. It holds exactly what it bought.
    const anon = byKey.get(W.anon)!;
    assert.deepEqual([anon.basis_usd, anon.basis_complete, anon.value_usd, anon.pnl_usd, anon.pnl_multiple], ["1500.00", true, "1875.00", "375.00", "1.2500"]);
    assert.equal(anon.share_bps, 0);
    // buys=1: every claim and buy at its own dollars. Maya paid $40 + $20 + $4; the whale's transfer in was not bought.
    const bought = async () => Object.fromEntries((await ok<HomeHoldersPage>(await holders(`${coin}&limit=10&buys=1`), "home-holders-page", "public, s-maxage=10"))
      .holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, [holder.bought_usd, holder.first_buy_ms]]));
    // Maya's first is her claim, two days ago; the whale's its buy (its later ones are past the watermark).
    assert.deepEqual(await bought(), { [W.anon]: ["1500.00", now - 90 * MINUTE], maya: ["64.00", now - 2 * DAY], [W.leo]: [null, null] });
    assert.ok(page.holders.every((holder) => !("bought_usd" in holder) && !("first_buy_ms" in holder)), "a reader that did not ask never sees them");
    // Who shares is the primary's answer: a replica still showing Maya sharing after she withdrew publishes nothing of hers.
    const noSharing: ReadableDatabase = { read: (text, values, rowMode) => (text === CONSENT_SQL ? replica.read(text, [[], values?.[1]]) : replica.read(text, values, rowMode)) as never };
    const mayaFrom = async (db: ReadableDatabase, primary: ReadableDatabase | (() => ReadableDatabase)) => (await readHomeHolders(db, ORBIT, 10, { nowMs: Date.now(), terms, hiddenKinds: [], buys: true, primary: typeof primary === "function" ? primary : () => primary }))
      .holders.find((holder) => holder.actor.type === "account" && holder.actor.callsign === "maya")!;
    const withdrawn = await mayaFrom(replica, noSharing);
    assert.deepEqual([withdrawn.basis_usd, withdrawn.average_entry_usd, withdrawn.bought_usd, withdrawn.first_buy_ms], [null, null, null, null]);
    assert.deepEqual([(await mayaFrom(replica, replica)).bought_usd], ["64.00"]);
    // The replica, which grouped her balance, naming other wallets than the primary (a link it has not seen) withholds her figures.
    const lagging: ReadableDatabase = { read: (text, values, rowMode) => (text === ACCOUNT_WALLETS_SQL ? replica.read(text, [[], values?.[1]]) : replica.read(text, values, rowMode)) as never };
    const mismatched = await mayaFrom(lagging, replica);
    assert.deepEqual([mismatched.balance, mismatched.basis_usd, mismatched.bought_usd], ["1350000000000", null, null]);
    // The primary failing withholds the accounts' figures; the page of balances still answers.
    // It is observed: the consent read reports itself unavailable. A primary that cannot even be opened does the same.
    const sources: string[] = [];
    const info = console.info;
    const metrics = process.env.MISSION_CONTROL_METRICS;
    console.info = (line: unknown) => {
      try {
        const metric = JSON.parse(String(line)) as Record<string, unknown>;
        if (metric.metric === "social.source") sources.push(`${String(metric.source)}:${String(metric.outcome)}`);
      } catch { /* Not a metric line. */ }
    };
    process.env.MISSION_CONTROL_METRICS = "on";
    try {
      const down: ReadableDatabase = { read: () => Promise.reject(new Error("primary down")) };
      const unreachable = await mayaFrom(replica, down);
      assert.deepEqual([unreachable.balance, unreachable.basis_usd, unreachable.bought_usd], ["1350000000000", null, null]);
      const unopened = await mayaFrom(replica, () => { throw new Error("no primary"); });
      assert.deepEqual([unopened.balance, unopened.basis_usd, unopened.bought_usd], ["1350000000000", null, null]);
    } finally {
      console.info = info;
      if (metrics === undefined) delete process.env.MISSION_CONTROL_METRICS;
      else process.env.MISSION_CONTROL_METRICS = metrics;
    }
    assert.deepEqual(sources.filter((source) => source.startsWith("home_holders_consent")), ["home_holders_consent:unavailable", "home_holders_consent:unavailable"]);
    // A claim paid by a commitment stamped at no dollars would read as free: unknown instead.
    const freeRider = hex("bb07");
    await seedChainRead(admin, {
      activity: [
        row("presale_commit", freeRider, now - 3 * HOUR, { checkpoint: 59_001, quote_amount: "1000000", usd_value: "0" }),
        row("presale_claim", freeRider, now - 2 * HOUR, { checkpoint: 59_002, coin_amount: "25000000000", quote_refund: "0" }),
      ],
      coin_balances: [{ coin_type: ORBIT, owner: freeRider, balance: "25000000000", updated_checkpoint: 50_000 }],
    });
    assert.deepEqual((await bought())[freeRider], [null, null]);
    // avg_buy=1: a claim counts at its commitments' dollars less the refund.
    const claimer = hex("bb08");
    await seedChainRead(admin, {
      activity: [
        row("presale_commit", claimer, now - 3 * HOUR, { checkpoint: 59_003, quote_amount: "2000000", usd_value: "2.00" }),
        row("presale_claim", claimer, now - 2 * HOUR, { checkpoint: 59_004, coin_amount: "10000000000", quote_refund: "1000000" }),
      ],
      coin_balances: [{ coin_type: ORBIT, owner: claimer, balance: "10000000000", updated_checkpoint: 50_000 }],
    });
    const averages = async () => new Map((await ok<HomeHoldersPage>(await holders(`${coin}&limit=10&avg_buy=1`), "home-holders-page", "public, s-maxage=10"))
      .holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, holder.average_buy_usd]));
    const average = await averages();
    assert.deepEqual([claimer, freeRider, "maya", W.leo].map((who) => average.get(who)), ["0.1", null, "0.04", null]);
    // Sharing from yesterday: her commitment and claim came before, so nothing she paid is attributed to her name.
    await admin.query("UPDATE social_accounts SET sharing_since = $1 WHERE account_id = $2", [new Date(now - DAY), A.maya]);
    assert.deepEqual((await bought()).maya, [null, null]);
    // Her average leaves that claim out, and still counts one her other wallet made since.
    await seedChainRead(admin, { activity: [
      row("presale_commit", W.mayaB, now - 90 * MINUTE, { checkpoint: 59_005, quote_amount: "4000000", usd_value: "4.00" }),
      row("presale_claim", W.mayaB, now - 80 * MINUTE, { checkpoint: 59_006, coin_amount: "700000000000", quote_refund: "0" }),
    ] });
    assert.equal((await averages()).get("maya"), "0.0215384615385");

    // Kai: named in the feed, two wallets, portfolio not shared. Each wallet is its own unnamed holder with its own
    // figures; no answer sums them, names them or carries his why.
    const kai = { id: uuid(3), a: hex("aa04"), b: hex("aa05") };
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, portfolio_public, sharing_since, onboarded_at)
      VALUES ($1, $2, 'kai', 'Name kai', 'x-kai', 'kai', 'public', false, $3, $3)`, [kai.id, did("kai"), new Date(now - 400 * DAY).toISOString()]);
    for (const wallet of [kai.a, kai.b]) {
      await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, $3)", [wallet, kai.id, new Date(now - 400 * DAY).toISOString()]);
    }
    const kaiBuy = { ...trade("buy", kai.a, 6, now - 30 * MINUTE), checkpoint: 59_100 };
    await seedChainRead(admin, {
      activity: [kaiBuy, { ...trade("buy", kai.b, 3, now - 20 * MINUTE), checkpoint: 59_101 }],
      coin_balances: [
        { coin_type: ORBIT, owner: kai.a, balance: "150000000000", updated_checkpoint: 50_000 },
        { coin_type: ORBIT, owner: kai.b, balance: "75000000000", updated_checkpoint: 50_000 },
      ],
    });
    await admin.query("INSERT INTO social_whys (why_id, entry_id, author_account_id, text) VALUES ($1, $2, $3, 'Kai thesis')",
      [uuid(0xe1), `a:${kaiBuy.checkpoint}:${kaiBuy.tx_slot}:${kaiBuy.event_slot}:${kaiBuy.part}`, kai.id]);
    const figures = (holder: HomeHoldersPage["holders"][number] | undefined) =>
      holder && [holder.balance, holder.basis_usd, holder.basis_complete, holder.average_entry_usd, holder.pnl_usd, holder.pnl_multiple, holder.why];
    const read = async (query = "") => {
      const answer = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10${query}`), "home-holders-page", "public, s-maxage=10");
      return { answer, of: new Map(answer.holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, holder])) };
    };
    const unnamed = await read("&avg_buy=1&holder_wallet=1&exits=1&why=1");
    assert.deepEqual(figures(unnamed.of.get(kai.a)), ["150000000000", "6.00", true, "0.04", "1.50", "1.2500", null]);
    assert.deepEqual(figures(unnamed.of.get(kai.b)), ["75000000000", "3.00", true, "0.04", "0.75", "1.2500", null]);
    assert.equal(unnamed.of.get(kai.a)?.average_buy_usd, "0.04");
    assert.ok(!unnamed.of.has("kai") && !unnamed.of.has("leo"));
    for (const secret of ["kai", "leo", "Kai thesis", "Leo"]) assert.ok(!JSON.stringify(unnamed.answer).includes(secret), secret);
    // Once kai shares his portfolio, his two wallets are one named holder with the same total.
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [kai.id]);
    const named = await read("&why=1");
    assert.deepEqual(figures(named.of.get("kai")), ["225000000000", "9.00", true, "0.04", "2.25", "1.2500", "Kai thesis"]);
    assert.ok(!named.of.has(kai.a) && !named.of.has(kai.b));
  }));

test("exits=1 adds what each holder sold; unknown proceeds and a reader that did not ask stay without", { skip }, () =>
  withFixture(async ({ admin, now, holders }) => {
    const exits = async () => {
      const page = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10&exits=1`), "home-holders-page", "public, s-maxage=10");
      return Object.fromEntries(page.holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, [holder.sold_atoms, holder.proceeds_usd]]));
    };
    await settle(admin);
    // Maya sold 250 for $10 from her second wallet; the whale 50,000 for $2,000, before any buy the ledger saw. Leo's
    // portfolio is private, so his wallet is unnamed; it never sold.
    assert.deepEqual(await exits(), { [W.anon]: ["50000000000000", "2000.00"], maya: ["250000000000", "10.00"], [W.leo]: ["0", "0.00"] });
    // A claim past the presale bound may be in a balance but never in the ledger: Maya is unknown until the next read.
    await seedChainRead(admin, { activity: [row("presale_claim", W.mayaA, Date.now() + HOUR, { checkpoint: 9_000_000, coin_amount: "1000000000" })] });
    assert.deepEqual((await exits()).maya, [null, null]);
    await settle(admin);
    // The presale pipeline ahead of the market at rest: a claim between the bounds is in her ledger, not yet her balance.
    await admin.query(advanceWatermark(9_000_005, 0, "presale"));
    await seedChainRead(admin, { activity: [row("presale_claim", W.mayaA, Date.now() + HOUR, { checkpoint: 9_000_001, coin_amount: "1000000000" })] });
    assert.deepEqual((await exits()).maya, [null, null]);
    await settle(admin);
    // A newcomer that bought and never sold: a known zero.
    const newcomer = hex("bb02");
    await seedChainRead(admin, {
      activity: [{ ...trade("buy", newcomer, 1, now - HOUR), checkpoint: 59_000 }],
      coin_balances: [{ coin_type: ORBIT, owner: newcomer, balance: "25000000000", updated_checkpoint: 50_000 }],
    });
    assert.deepEqual((await exits())[newcomer], ["0", "0.00"]);
    // One more sale by the whale, unpriced: its exits are unknown, not $2,000 over fewer tokens.
    await seedChainRead(admin, { activity: [{ ...trade("sell", W.anon, 5, now - HOUR, null), checkpoint: 59_001 }] });
    assert.deepEqual((await exits())[W.anon], [null, null]);
    // Open tabs from before the fields refuse a holder that carries them.
    const plain = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.ok(plain.holders.every((holder) => !("sold_atoms" in holder) && !("proceeds_usd" in holder)));
  }));

test("presale exits respect the wallet snapshot and the pool accounting cutoff", { skip }, () =>
  withFixture(async ({ admin, now, holders }) => {
    await settle(admin);
    const read = async () => (await cachedOk(await holders(`${coin}&limit=10&exits=1`))).holders
      .find(holder => holder.actor.type === "account" && holder.actor.callsign === "maya")!;
    const lateWallet = hex("bf17");
    await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, $3)",
      [lateWallet, A.maya, new Date(now + HOUR).toISOString()]);
    await seedChainRead(admin, { activity: [{ ...trade("sell", lateWallet, 1, now - HOUR), checkpoint: 57_010 }] });
    assert.equal((await read()).proceeds_usd, "10.00");
    // A trade of the sale's coin counts even when its row does not name the sale.
    await seedChainRead(admin, { activity: [{ ...trade("sell", W.mayaA, 1, now - HOUR), checkpoint: 57_009, presale_id: null }] });
    assert.equal((await read()).proceeds_usd, "11.00");
    await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint = 57012");
    await seedChainRead(admin, { activity: [{ ...trade("sell", W.mayaA, 1, now - HOUR), checkpoint: 57_011, event_slot: 4_294_967_295 }] });
    const guarded = await read();
    assert.deepEqual([guarded.basis_usd, guarded.sold_atoms, guarded.proceeds_usd], [null, null, null]);
  }));

test("a holder reward costs nothing, and coins somebody sent stay out of the entry, the cost and the PnL", { skip }, () =>
  withFixture(async ({ admin, now, holders }) => {
    const [keeper, gifted] = [hex("cc02"), hex("cc03")];
    const tokens = (count: number) => String(count * 1_000_000_000);
    await launchCurve(admin, now, hex("de02"));
    // $4 for 100 tokens, 25 paid as rewards, 10 sent by somebody: 135 held.
    await seedChainRead(admin, {
      activity: [onCurve(now - 8 * HOUR, "buy", keeper, 4, 57_002)],
      coin_balances: [{ owner: keeper, count: 135 }, { owner: gifted, count: 10 }].map(({ owner, count }) => ({ coin_type: CURVE, owner, balance: tokens(count), updated_checkpoint: 50_000 })),
    });
    await admin.query(`INSERT INTO blast_infra_fixture.vaults (vault_id,meme_type,venue_type,pool_id,quote_type,created_checkpoint)
      VALUES ('vault',$1,'cetus','pool',$2,1), ('other','0x9::other::OTHER','cetus','pool-2',$2,1)`, [CURVE, QUOTE]);
    await admin.query("INSERT INTO blast_infra_fixture.vault_rounds VALUES ('round','vault',1), ('round-2','other',1)");
    await admin.query(`INSERT INTO blast_infra_fixture.vault_reward_payouts VALUES
      ('round',1,'vault',$1,$2,0,57003,1,1,$4,'Paid',NULL), ('round-2',1,'other',$1,$3,0,57003,1,2,$4,'Paid',NULL)`, [keeper, tokens(25), tokens(900), now - 7 * HOUR]);
    const read = async (extra: string) => (await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(CURVE)}&limit=10${extra}`), "home-holders-page", "public, s-maxage=10")).holders;
    const figures = (await read("&received=1")).map(({ basis_usd, basis_complete, average_entry_usd, received_atoms }) => [basis_usd, basis_complete, average_entry_usd, received_atoms]);
    assert.deepEqual(figures, [["4.00", true, "0.032", tokens(10)], [null, true, null, tokens(10)]]);
    assert.ok((await read("")).every((holder) => !("received_atoms" in holder)), "only a caller that asks gets the field");
    // A reward the balances may hold and the ledger does not is no gift: the figures wait until the reads agree.
    await admin.query(`INSERT INTO blast_infra_fixture.vault_reward_payouts VALUES ('round',2,'vault',$1,$2,0,9000000,1,1,$3,'Paid',NULL)`, [keeper, tokens(25), now]);
    const [late] = await read("&received=1");
    assert.deepEqual([late!.basis_usd, late!.basis_complete, late!.received_atoms], [null, false, undefined]);
  }));

test("what a swap's route keeps is its fee, no sale, and a swap the wallet signed needs no other proof", { skip }, () =>
  withFixture(async ({ admin, now, holders }) => {
    const [routed, signed, split] = [hex("cc02"), hex("cc03"), hex("cc04")];
    const at = now - 6 * HOUR;
    const milli = (count: number) => String(count * 1_000_000);
    await launchCurve(admin, now, hex("de02"));
    await graduateCurve(admin);
    // Every row read from balance changes is unclassified here, as one of a transaction the indexer cannot parse.
    await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint = 57100");
    const swap = (actor: string, checkpoint: number) => onCurve(at, "buy", actor, 4, checkpoint, { venue: "cetus" });
    const leftover = (actor: string, checkpoint: number, kept: number) => offCurve(at, "sell", actor, 4, checkpoint, { venue: "other", coin_amount: milli(kept), usd_value: null });
    await seedChainRead(admin, {
      activity: [
        // $4 for 100 tokens, 0.3 of them kept by the route.
        swap(routed, 57_002), leftover(routed, 57_002, 300),
        // A swap only its balance changes show, beside the pool's own $4 swap.
        offCurve(at, "buy", signed, 4, 57_003),
        // 40 of the 100 left the wallet: too many for a fee, so what they were sold for is not known.
        swap(split, 57_004), leftover(split, 57_004, 40_000),
      ],
      coin_balances: [[routed, 99_700], [signed, 100_000], [split, 60_000]].map(([owner, count]) => ({ coin_type: CURVE, owner: String(owner), balance: milli(Number(count)), updated_checkpoint: 50_000 })),
    });
    await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume VALUES (57003, 0, 3, $2, 'cetus', 'pool', $1, $3, 4000000, 4)", [CURVE, at, QUOTE]);
    const page = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(CURVE)}&limit=10&exits=1&received=1`), "home-holders-page", "public, s-maxage=10");
    const of = new Map(page.holders.map((holder) => [holder.actor.type === "address" ? holder.actor.address : "", [holder.basis_usd, holder.basis_complete, holder.received_atoms, holder.sold_atoms, holder.proceeds_usd]]));
    assert.deepEqual(of.get(routed), ["4.00", true, "0", "0", "0.00"], "the whole price for the 99.7 that arrived");
    assert.deepEqual(of.get(signed), ["4.00", true, "0", "0", "0.00"]);
    assert.deepEqual(of.get(split), [null, false, undefined, null, null]);
  }));

test("a curve coin's holders have their entry and exits, filling and graduated, by the portfolio's rule", { skip }, () =>
  withFixture(async ({ admin, now, holders, cachedHolders }) => {
    const [trader, keeper, gifted] = [hex("cc01"), hex("cc02"), hex("cc03")];
    const tokens = (count: number) => String(count * 1_000_000_000);
    const balance = (owner: string, count: number) => ({ coin_type: CURVE, owner, balance: tokens(count), updated_checkpoint: 50_000 });
    const setBalance = (owner: string, count: number) => admin.query("UPDATE blast_infra_fixture.coin_balances SET balance = $3 WHERE coin_type = $1 AND owner = $2", [CURVE, owner, tokens(count)]);
    const figures = async () => {
      const page = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(CURVE)}&limit=10&exits=1`), "home-holders-page", "public, s-maxage=10");
      return Object.fromEntries(page.holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address,
        [holder.basis_usd, holder.basis_complete, holder.average_entry_usd, holder.sold_atoms, holder.proceeds_usd]]));
    };
    const unknown = [null, false, null, null, null];
    await launchCurve(admin, now, hex("de02"));
    await seedChainRead(admin, {
      activity: [
        // $10 for 250 tokens, then 100 of them for $8: 150 left at $0.04.
        onCurve(now - 9 * HOUR, "buy", trader, 10, 57_000),
        onCurve(now - 8 * HOUR, "sell", trader, 8, 57_001, { coin_amount: tokens(100) }),
        onCurve(now - 8 * HOUR, "buy", keeper, 4, 57_002),
        // Maya's two wallets are one holder: bought on one, sold from the other.
        onCurve(now - 8 * HOUR, "buy", W.mayaA, 2, 57_003),
        onCurve(now - 7 * HOUR, "sell", W.mayaB, 1, 57_004),
        onCurve(now - 7 * HOUR, "buy", W.leo, 1, 57_005),
        // Another coin's trades by the same wallet are not this one's.
        { ...trade("sell", trader, 500, now - 7 * HOUR), checkpoint: 57_006 },
      ],
      coin_balances: [balance(trader, 150), balance(keeper, 100), balance(W.mayaA, 25), balance(W.leo, 24), balance(gifted, 10)],
    });
    const filling = {
      [trader]: ["6.00", true, "0.04", tokens(100), "8.00"],
      [keeper]: ["4.00", true, "0.04", "0", "0.00"],
      maya: ["1.00", true, "0.04", tokens(25), "1.00"],
      [W.leo]: ["0.96", true, "0.04", "0", "0.00"], // his portfolio is private, so his wallet is unnamed, with its own figures
      [gifted]: [null, true, null, "0", "0.00"], // a transfer in: no cost to measure, and nothing sold
    };
    assert.deepEqual(await figures(), filling);
    const prices = async () => {
      const path = `?coin=${encodeURIComponent(CURVE)}&limit=10&avg_buy=1`;
      const page = await ok<HomeHoldersPage>(await holders(path), "home-holders-page", "public, s-maxage=10");
      return Object.fromEntries(page.holders.map(holder => [
        holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, holder.average_buy_usd,
      ]));
    };
    const plain = `?coin=${encodeURIComponent(CURVE)}&limit=10`;
    const cached = async (suffix = "") => {
      const page = await cachedOk(await cachedHolders(plain + suffix));
      return page.holders.find(holder => holder.actor.type === "account" && holder.actor.callsign === "maya")!;
    };
    assert.equal("average_buy_usd" in await cached(), false);
    assert.equal((await cached("&avg_buy=1")).average_buy_usd, "0.04");
    const buys = async (suffix: string, trading = true) => {
      const page = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(CURVE)}&limit=10${suffix}`, trading), "home-holders-page", "public, s-maxage=10");
      return Object.fromEntries(page.holders.map(holder => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address,
        "bought_usd" in holder || "first_buy_ms" in holder ? [holder.bought_usd, holder.first_buy_ms] : "absent"]));
    };
    assert.deepEqual(await buys("&buys=1"), {
      [trader]: ["10.00", now - 9 * HOUR], // a sale changes nothing bought
      [keeper]: ["4.00", now - 8 * HOUR],
      maya: ["2.00", now - 8 * HOUR], // bought on one wallet, sold from the other: one holder
      [W.leo]: ["1.00", now - 7 * HOUR], // keeps his portfolio private: his figures, unnamed
      [gifted]: ["0.00", null], // a transfer in was not bought
    });
    assert.ok(Object.values(await buys("")).every(value => value === "absent"), "a reader that did not ask never sees them");
    assert.ok(Object.values(await buys("&buys=1", false)).every(value => Array.isArray(value) && value[0] === null && value[1] === null), "trading hidden: no buys");
    assert.equal((await cached("&buys=1")).bought_usd, "2.00");
    assert.equal("bought_usd" in await cached(), false, "the cache keeps the two shapes apart");
    assert.equal((await cached("&holder_wallet=1")).holder_wallet, W.mayaA);
    assert.equal("holder_wallet" in await cached(), false);
    const named = await cachedOk(await cachedHolders(plain + "&holder_wallet=1"));
    assert.deepEqual(named.holders.flatMap(row => row.holder_wallet ?? []), [W.mayaA]);
    const grouped = await cachedOk(await cachedHolders(coin + "&holder_wallet=1"));
    const maya = grouped.holders.find(row => row.actor.type === "account" && row.actor.callsign === "maya");
    assert.ok(maya);
    assert.equal("holder_wallet" in maya, false, "two holding wallets have no single address to copy");
    assert.equal("average_buy_usd" in await cached(), false);
    const before = await prices();
    assert.deepEqual([before[trader], before.maya, before[W.leo], before[gifted]], ["0.04", "0.04", "0.04", null]);
    await setBalance(trader, 175);
    assert.equal((await figures())[trader]![2], "0.04", "25 tokens somebody sent change no figure");
    assert.equal((await prices())[trader], "0.04");
    await setBalance(trader, 150);
    // What the wallet proved it paid, fee included, comes before the swap's own price, as in the portfolio.
    await admin.query(`INSERT INTO blast_infra_fixture.pnl_receipt_settlements
      SELECT checkpoint, tx_slot, event_slot, part, quote_type, 5000000, 5 FROM blast_infra_fixture.activity WHERE checkpoint = 57002`);
    assert.deepEqual((await figures())[keeper], ["5.00", true, "0.05", "0", "0.00"]);
    await admin.query("DELETE FROM blast_infra_fixture.pnl_receipt_settlements");
    const tradesHidden = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(CURVE)}&limit=10&exits=1&avg_buy=1`, false), "home-holders-page", "public, s-maxage=10");
    assert.ok(tradesHidden.holders.every(holder => holder.average_buy_usd === null));
    assert.ok(tradesHidden.holders.every((holder) => holder.sold_atoms === null && holder.proceeds_usd === null), "trading hidden: no exits");
    // A trade committed after the read took its bounds may be in a balance but not in the ledger: that holder is
    // unknown, the others stand. Maya's B wallet holds nothing, so only the trade can show her sale.
    const pastBound = [onCurve(Date.now() + HOUR, "sell", keeper, 1, 9_000_000), onCurve(Date.now() + HOUR, "sell", W.mayaB, 1, 9_000_001)];
    await seedChainRead(admin, { activity: pastBound });
    const ahead = await figures();
    assert.deepEqual([ahead[keeper], ahead.maya, ahead[trader]], [unknown, unknown, filling[trader]]);
    await admin.query("DELETE FROM blast_infra_fixture.activity WHERE checkpoint >= 9000000");
    assert.deepEqual(await figures(), filling);

    await graduateCurve(admin);
    assert.deepEqual(await figures(), filling, "graduating changes nobody's history");
    // After it: 50 more sold on a pool for $10, one position with the curve's trades.
    await seedChainRead(admin, { activity: [offCurve(now - 6 * HOUR, "sell", trader, 10, 57_010, { coin_amount: tokens(50) })] });
    await setBalance(trader, 100);
    assert.deepEqual((await figures())[trader], ["4.00", true, "0.04", tokens(150), "18.00"]);

    // A pool trade from before the P&L period is unclassified, so its holder is unknown; curve trades need no classification.
    const periodFrom = (checkpoint: number) => admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint = $1", [checkpoint]);
    await periodFrom(57_011);
    const unclassified = await figures();
    assert.deepEqual([unclassified[trader], unclassified[keeper]], [unknown, filling[keeper]]);
    await periodFrom(1);

    // One unpriced sale: the entry stands, the exits are unknown.
    await seedChainRead(admin, { activity: [offCurve(now - 5 * HOUR, "sell", trader, 1, 57_011, { usd_value: null })] });
    await setBalance(trader, 75);
    assert.deepEqual((await figures())[trader], ["3.00", true, "0.04", null, null]);
    // A pool buy in one transaction with a curve sell: the net amounts cannot say what was paid, so nothing is claimed.
    await seedChainRead(admin, { activity: [onCurve(now - 4 * HOUR, "sell", keeper, 1, 57_012), offCurve(now - 4 * HOUR, "buy", keeper, 1, 57_012)] });
    assert.deepEqual((await figures())[keeper], unknown);
    await admin.query("UPDATE social_accounts SET sharing_since = $1 WHERE account_id = $2", [new Date(now - HOUR), A.maya]);
    assert.equal((await prices()).maya, null, "the buy predates public sharing");
    assert.deepEqual((await buys("&buys=1")).maya, [null, null], "so does what she paid");
    // A buy stamped at no dollars is taken for unpriced, as the average buy takes it.
    await seedChainRead(admin, { activity: [onCurve(now - 3 * HOUR, "buy", gifted, 1, 57_014, { usd_value: "0" })] });
    assert.deepEqual((await buys("&buys=1"))[gifted], [null, null]);
    // A trade the indexer could not resolve.
    await seedChainRead(admin, { activity: [offCurve(now - 3 * HOUR, "buy", W.mayaB, 0, 57_013, { kind: "trade_unresolved", coin_amount: null, usd_value: null })] });
    assert.deepEqual((await figures()).maya, unknown);
  }));

test("a tracked pool's coin, launched on no curve, claims no entry or exits from its partial trades", { skip }, () =>
  withFixture(async ({ admin, now, holders }) => {
    const { coinType } = trackedPoolCoins()[0]!;
    await seedChainRead(admin, {
      activity: [{ ...trade("buy", W.mayaA, 10, now - HOUR), checkpoint: 57_000, coin_type: coinType, presale_id: null }, { ...trade("sell", W.mayaA, 4, now - HOUR), checkpoint: 57_001, coin_type: coinType, presale_id: null }],
      coin_balances: [{ coin_type: coinType, owner: W.mayaA, balance: "150000000000", updated_checkpoint: 50_000 }],
    });
    const page = await ok<HomeHoldersPage>(await holders(`?coin=${encodeURIComponent(coinType)}&limit=10&exits=1&holder_wallet=1`), "home-holders-page", "public, s-maxage=10");
    assert.equal(page.holders[0]?.actor.type, "account");
    assert.equal("holder_wallet" in page.holders[0]!, false);
    assert.deepEqual(page.holders.map((holder) => [holder.basis_usd, holder.average_entry_usd, holder.sold_atoms, holder.proceeds_usd]), [[null, null, null, null]]);
  }));

test("parity: a named holder's why is its latest active why on its own post about the coin; an unnamed wallet has none", { skip }, () =>
  withFixture(async ({ admin, activity, holders }) => {
    const entry = (row: ChainActivityRow) => `a:${row.checkpoint}:${row.tx_slot}:${row.event_slot}:${row.part}`;
    const [mayaCommit, mayaClaim, mayaBuy, , , leoBuy] = activity;
    const why = (n: number, row: ChainActivityRow, author: string, text: string) =>
      admin.query("INSERT INTO social_whys (why_id, entry_id, author_account_id, text) VALUES ($1, $2, $3, $4)", [uuid(0xc0 + n), entry(row!), author, text]);
    await why(1, mayaCommit!, A.maya, "Early to the team");
    await why(2, mayaBuy!, A.maya, "Adding on the breakout");
    await why(3, leoBuy!, A.leo, "Leo's case");
    // A why by leo on maya's claim is no thesis of his: the naming rule names maya for it.
    await why(4, mayaClaim!, A.leo, "Not leo's post");
    const page = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    const whyOf = new Map(page.holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, holder.why]));
    // Maya's newest. Leo keeps his portfolio private, so his wallet is unnamed and carries no why: his why would name it.
    assert.deepEqual([...whyOf], [[W.anon, null], ["maya", "Adding on the breakout"], [W.leo, null]]);
    // While trading is hidden, a why on a trade is no thesis: maya's commit why is the line.
    const hiddenPage = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`, false), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(hiddenPage.holders.map((holder) => holder.why), [null, "Early to the team", null]);
    // A deleted why is none; the next newest is the line.
    await admin.query("UPDATE social_whys SET state = 'deleted', deleted_at = now() WHERE why_id = $1", [uuid(0xc2)]);
    const after = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(after.holders.map((holder) => holder.why), [null, "Early to the team", null]);
  }));

test("gap 7: big trades are the span's trades of at least $1,000; my swaps are every trade of the viewer's wallets", { skip }, () =>
  withFixture(async ({ now, trades, mine }) => {
    const span = `${coin}&from_ms=${now - 2 * DAY}&to_ms=${now + HOUR}`;
    const big = await ok<HomeChartTradesPage>(await trades(span), "home-chart-trades-page");
    assert.deepEqual(big.trades.map((row) => [row.side, row.usd, row.actor.type]), [["buy", "1500.00", "address"], ["sell", "2000.00", "address"]]);
    assert.equal(big.to_ms, now, "the span ends at the chain clock, never past it");
    assert.equal(big.min_usd, 1_000);
    assert.match(big.trades[0]!.entry_id, /^a:\d+:0:1:0$/);
    const larger = await ok<HomeChartTradesPage>(await trades(`${span}&min_usd=1800`), "home-chart-trades-page");
    assert.deepEqual(larger.trades.map((row) => row.usd), ["2000.00"]);
    const own = await ok<HomeChartTradesPage>(await mine("maya", span), "home-chart-trades-page", "private, no-store");
    assert.deepEqual(own.trades.map((row) => [row.side, row.usd]), [["buy", "4.00"], ["sell", "10.00"], ["buy", "20.00"]]);
    assert.ok(own.trades.every((row) => row.actor.type === "account" && row.actor.callsign === "maya"));
    assert.equal(own.min_usd, null);
    assert.equal((await mine(null, span)).status, 401);
  }));


test("creator=1: a sale creator's trades at any size but dust, newest first, cut at the cap and said so", { skip }, () =>
  withFixture(async ({ admin, now, trades }) => {
    const dev = hex("de01");
    const span = `${coin}&from_ms=${now - 2 * DAY}&to_ms=${now}`;
    const creatorTrades = async () => ok<HomeChartTradesPage>(await trades(`${span}&creator=1`), "home-chart-trades-page");
    assert.deepEqual((await creatorTrades()).trades, [], "no creator indexed: none, not everyone's");
    await admin.query("UPDATE blast_infra_fixture.presales SET creator = $2 WHERE presale_id = $1", [ORBIT_ID, dev]);
    const at = (row: ChainActivityRow, checkpoint: number): ChainActivityRow => ({ ...row, checkpoint });
    await seedChainRead(admin, { activity: [
      at(trade("buy", dev, 3, now - 5 * HOUR), 58_000),
      at(trade("sell", dev, 400, now - 4 * HOUR), 58_001),
      at(trade("sell", dev, 0.005, now - 3 * HOUR, "0.005"), 58_002),
      at(trade("sell", dev, 50, now - 3 * DAY), 58_003),
    ] });
    const page = await creatorTrades();
    assert.deepEqual(page.trades.map((row) => [row.side, row.usd]), [["sell", "400.00"], ["buy", "3.00"]], "under $1,000 kept; dust, other wallets and the span's outside left out");
    assert.deepEqual([page.min_usd, page.truncated], [null, false]);
    assert.deepEqual((await ok<HomeChartTradesPage>(await trades(`${span}&creator=1`, false), "home-chart-trades-page")).trades, [], "trading hidden: none");
    const big = await ok<HomeChartTradesPage>(await trades(span), "home-chart-trades-page");
    assert.deepEqual(big.trades.map((row) => row.usd), ["1500.00", "2000.00"], "everyone else's floor stands");
    // As many more as a page holds, all newer: the page keeps the newest and says it was cut.
    await seedChainRead(admin, { activity: Array.from({ length: HOME_CHART_TRADES_MAX }, (_, i) => at(trade("sell", dev, 2, now - 2 * HOUR + i * 1_000), 58_100 + i)) });
    const cut = await creatorTrades();
    assert.deepEqual([cut.trades.length, cut.truncated], [HOME_CHART_TRADES_MAX, true]);
    assert.ok(cut.trades.every((row) => row.usd === "2.00"));
    const rest = await ok<HomeChartTradesPage>(await trades(`${coin}&from_ms=${now - 2 * DAY}&to_ms=${cut.trades.at(-1)!.timestamp_ms - 1}&creator=1`), "home-chart-trades-page");
    assert.deepEqual([rest.trades.map((row) => row.usd), rest.truncated], [["400.00", "3.00"], false], "an earlier to_ms reads on");
  }));

test("creator=1: a curve coin answers its dev's trades, the launcher's until the fee cap moves; a coin nobody launched here has none, an unknown one is not found", { skip }, () =>
  withFixture(async ({ admin, now, trades }) => {
    const launcher = hex("de02");
    const claimer = hex("de03");
    await launchCurve(admin, now, launcher, claimer);
    // The launcher sent the coins of its buy on: the row its balances left is no sale of the dev's.
    const sentOn = { ...onCurve(now - HOUR, "buy", launcher, 20, 57_000), kind: "trade_sell", event_slot: 4_294_967_295, part: 1, venue: "other", usd_value: null };
    await seedChainRead(admin, { activity: [sentOn, onCurve(now - HOUR, "buy", launcher, 20, 57_000), onCurve(now - HOUR, "sell", launcher, 15, 57_001), onCurve(now - HOUR, "buy", claimer, 9, 57_002), onCurve(now - HOUR, "buy", W.anon, 30, 57_003)] });
    const span = `&from_ms=${now - DAY}&to_ms=${now}&creator=1`;
    const sides = async (coinType: string) => (await ok<HomeChartTradesPage>(await trades(`?coin=${encodeURIComponent(coinType)}${span}`), "home-chart-trades-page")).trades.map((row) => [row.side, row.usd]);
    const launched = [["sell", "15.00"], ["buy", "20.00"]];
    assert.deepEqual(await sides(CURVE), launched, "the launcher's, not the wallet that claimed the creator's rights");
    await graduateCurve(admin);
    assert.deepEqual(await sides(CURVE), launched);
    await admin.query("UPDATE coins SET metadata=jsonb_build_object('dev',$1::text) WHERE coin_type=$2", [claimer, CURVE]);
    assert.deepEqual(await sides(CURVE), [["buy", "9.00"]], "the markers follow the fee cap to its new owner");
    await admin.query("UPDATE coins SET metadata=jsonb_build_object('dev',NULL) WHERE coin_type=$1", [CURVE]);
    assert.deepEqual(await sides(CURVE), [], "a cap no wallet owns leaves no dev");
    const tracked = trackedPoolCoins()[0]!.coinType;
    await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      VALUES ($1,9,$2,$2,'{}',$3,41000,$4,1000000000000,0)`, [tracked, launcher, trackedPoolCoins()[0]!.poolKey, now - DAY]);
    await seedChainRead(admin, { activity: [{ ...onCurve(now - HOUR, "buy", launcher, 30, 57_004), coin_type: tracked, venue: "cetus" }] });
    assert.deepEqual(await sides(tracked), [], "partial pool history cannot identify creator trades from metadata");
    assert.equal((await trades(`?coin=${encodeURIComponent(`${hex("dead")}::coin::NOPE`)}${span}`)).status, 404);
  }));

test("Home keeps market and holder data when its runtime terms source is unavailable", { skip }, async (t) => {
  installRuntimeConfig();
  takeProcessSingleton("social.home-terms");
  t.after(() => { takeProcessSingleton("social.home-terms"); takeProcessSingleton("runtimeConfig"); });
  t.mock.method(globalThis, "fetch", async () => Response.json({ private: "provider failure" }, { status: 503 }));
  await withFixture(async ({ market, holders }) => {
    const answer = await ok<HomeCoinMarket>(await market(coin), "home-coin-market");
    assert.deepEqual([answer.price_usd, answer.supply, answer.fdv_usd, answer.market_cap_usd], ["0.05", null, null, null]);
    assert.deepEqual([answer.windows["24h"].buys, answer.windows["24h"].sells], [5, 1]);
    const page = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(page.holders.map((holder) => [holder.balance, holder.value_usd, holder.share_bps]), [
      ["37500000000000", "1875.00", null],
      ["1350000000000", "67.50", null],
      ["250000000000", "12.50", null],
    ]);
  }, readHomeTerms);
});

/* A cache hit answers with what is left of the entry's ten seconds, so its s-maxage counts down
   and this matches the header's shape rather than a fixed 10. */
async function cachedOk(response: Response): Promise<HomeHoldersPage> {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(validator.validate("home-holders-page", body).errors, []);
  assert.match(response.headers.get("cache-control") ?? "", /^public, s-maxage=\d+/);
  return body as HomeHoldersPage;
}

test("why=1 answers each thesis's post, age and rockets, and never reaches a caller that did not ask", { skip }, () =>
  withFixture(async ({ admin, activity, holders, cachedHolders }) => {
    const entry = (row: ChainActivityRow) => `a:${row.checkpoint}:${row.tx_slot}:${row.event_slot}:${row.part}`;
    const [, , mayaBuy, , , leoBuy] = activity;
    await admin.query("INSERT INTO social_whys (why_id, entry_id, author_account_id, text) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)",
      [uuid(0xd0), entry(mayaBuy!), A.maya, "Adding on the breakout", uuid(0xd1), entry(leoBuy!), A.leo, "Leo's case"]);
    /* Two rockets on maya's post and a fire that is not one, so the count is of rockets and not of
       reactions. Leo's post has none, which must read as 0 rather than null: he has a why. He shares his
       portfolio here, so his holder row is named and carries it. */
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [A.leo]);
    await admin.query("INSERT INTO social_reactions (entry_id, account_id, reaction) VALUES ($1,$2,'rocket'),($1,$3,'rocket'),($1,$2,'fire')",
      [entry(mayaBuy!), A.maya, A.leo]);
    const byName = (page: HomeHoldersPage, callsign: string) =>
      page.holders.find((holder) => holder.actor.type === "account" && holder.actor.callsign === callsign)!;

    const asked = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10&why=1`), "home-holders-page", "public, s-maxage=10");
    assert.equal(byName(asked, "maya").why_entry_id, entry(mayaBuy!));
    assert.equal(byName(asked, "maya").why_rockets, 2, "rockets only, not every reaction");
    assert.equal(typeof byName(asked, "maya").why_at_ms, "number");
    assert.equal(byName(asked, "leo").why_rockets, 0, "a why nobody reacted to is 0, not null");
    /* The anonymous wallet has no account and so no why: all three null, never absent, because the
       caller asked and a missing key would be indistinguishable from the read having failed. */
    const anon = asked.holders.find((holder) => holder.actor.type === "address")!;
    assert.deepEqual([anon.why_entry_id, anon.why_at_ms, anon.why_rockets], [null, null, null]);

    /* A caller that did not ask gets no such keys at all. Absent, not null: the holder schema is
       strict, so an older tab refuses the whole page over a key it does not know. */
    const plain = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.equal(plain.holders.every((holder) => !("why_entry_id" in holder)), true);
    assert.equal(byName(plain, "maya").why, "Adding on the breakout", "the text is answered either way");

    /* And the cache keeps them apart. Plain first, then why=1 on the same instance inside the
       window: a key without `why` would hand the second caller the first answer. */
    assert.equal("why_entry_id" in byName(await cachedOk(await cachedHolders(`${coin}&limit=10`)), "maya"), false);
    assert.equal(byName(await cachedOk(await cachedHolders(`${coin}&limit=10&why=1`)), "maya").why_entry_id, entry(mayaBuy!));
    assert.equal("why_entry_id" in byName(await cachedOk(await cachedHolders(`${coin}&limit=10`)), "maya"), false);
  }));

test("a plain holders read never sends the reaction-counting statement to the database", { skip }, () =>
  withFixture(async ({ admin, activity, holdersSql, scansOf }) => {
    const entry = (row: ChainActivityRow) => `a:${row.checkpoint}:${row.tx_slot}:${row.event_slot}:${row.part}`;
    const [, , mayaBuy] = activity;
    await admin.query("INSERT INTO social_whys (why_id, entry_id, author_account_id, text) VALUES ($1, $2, $3, $4)",
      [uuid(0xe0), entry(mayaBuy!), A.maya, "Adding on the breakout"]);

    /* The point of two shapes is which statement runs, and that is invisible in the response. This
       is the assertion that fails if the read stops choosing: replacing the
       `context.why === true ? HOLDER_WHYS_SQL : HOLDER_WHYS_PLAIN_SQL` expression in
       `readHomeHolders` with the flagged shape alone left every other test in both suites
       passing. Named rather than cited by line, because a line number is how the comment this
       replaces went stale within the hour. */
    const plain = await holdersSql(`${coin}&limit=10`);
    const asked = await holdersSql(`${coin}&limit=10&why=1`);
    const textOf = (statements: readonly { sql: string }[]) => statements.map((statement) => statement.sql);
    const plainSql = textOf(plain);
    const askedSql = textOf(asked);

    /* Set difference against the two constants, not a search for "social_reactions": a count moved
       behind a view whose text does not name the table would slip past a substring check, and so
       would a second statement added alongside. The two reads must differ in exactly one
       statement, and it must be these two. */
    assert.equal(askedSql.length, plainSql.length, "why=1 added or dropped a statement");
    assert.deepEqual(plainSql.filter((sql) => !askedSql.includes(sql)), [HOLDER_WHYS_PLAIN_SQL],
      "the plain read did not send HOLDER_WHYS_PLAIN_SQL, or sent something else alongside it");
    assert.deepEqual(askedSql.filter((sql) => !plainSql.includes(sql)), [HOLDER_WHYS_SQL],
      "the why=1 read did not send HOLDER_WHYS_SQL, or sent something else alongside it");

    /*
     * The assertion that holds the claim, and the only one that survives an author who does not
     * spell the table the way this test does. The set difference above pins *which constant ran*
     * and cannot see what the constant does, since editing a constant moves both sides at once.
     * Reading the SQL text missed an upper-cased name; reading the plan missed a function body and
     * dynamic SQL. Running the statements and asking the server what they scanned misses none of
     * those, because by then the table has been read or it has not.
     */
    assert.equal(await scansOf(plain, "social_reactions"), 0,
      `a plain holders read scanned social_reactions:\n${plainSql.join("\n---\n")}`);
    /* The positive control. Without it a `scansOf` that silently returned 0 -- a renamed stat
       view, a relation spelled differently -- would make the assertion above unfalsifiable. */
    assert.ok(await scansOf(asked, "social_reactions") > 0,
      "why=1 did not scan social_reactions, so the check above proves nothing");

    /* The count belongs outside the DISTINCT ON, or it runs once per candidate thesis instead of
       once per answered holder. Position, not the outer wrapper: the regex this replaces matched
       as long as a wrapper existed, so moving the count back inside and keeping the wrapper passed
       it -- which is not what its message claimed. */
    assert.ok(HOLDER_WHYS_SQL.indexOf("social_reactions") < HOLDER_WHYS_SQL.indexOf("DISTINCT ON"),
      "the rockets count moved back inside the DISTINCT ON");
  }));

test("a holder's rockets are its newest thesis's, not an older post's", { skip }, () =>
  withFixture(async ({ admin, activity, holders }) => {
    const entry = (row: ChainActivityRow) => `a:${row.checkpoint}:${row.tx_slot}:${row.event_slot}:${row.part}`;
    const [mayaCommit, , mayaBuy] = activity;
    /* Older post, two rockets; newer post, one. The answer must be the newer post and its own
       count -- a join that counted across a holder's posts would say three, and a count bound to
       the wrong row would say two. */
    await admin.query("INSERT INTO social_whys (why_id, entry_id, author_account_id, text, created_at) VALUES ($1,$2,$3,$4, now() - interval '1 hour'), ($5,$6,$7,$8, now())",
      [uuid(0xe1), entry(mayaCommit!), A.maya, "Early to the team", uuid(0xe2), entry(mayaBuy!), A.maya, "Adding on the breakout"]);
    await admin.query("INSERT INTO social_reactions (entry_id, account_id, reaction) VALUES ($1,$2,'rocket'),($1,$3,'rocket'),($4,$2,'rocket')",
      [entry(mayaCommit!), A.maya, A.leo, entry(mayaBuy!)]);

    const page = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10&why=1`), "home-holders-page", "public, s-maxage=10");
    const maya = page.holders.find((holder) => holder.actor.type === "account" && holder.actor.callsign === "maya")!;
    assert.equal(maya.why, "Adding on the breakout");
    assert.equal(maya.why_entry_id, entry(mayaBuy!));
    assert.equal(maya.why_rockets, 1, "the count must be the newest thesis's own, not summed across posts");
  }));

test("coin insights count distinct first-day buyers and rank every wallet even after a complete exit", { skip }, () =>
  withFixture(async ({ admin, now, setNow, cachedHolders, holders }) => {
    const start = Math.floor(now / DAY) * DAY;
    const fresh = hex("f001");
    const path = `?coin=${encodeURIComponent(CURVE)}&limit=1`;
    const query = path + "&insights=1";
    const read = async () => (await cachedOk(await holders(query))).insights;
    await launchCurve(admin, now, hex("de02"));
    await seedChainRead(admin, {
      activity: [
        { ...trade("sell", W.mayaA, 4, start - 1), checkpoint: 56_999 },
        onCurve(start, "buy", W.mayaA, 4, 57_000),
        onCurve(start, "sell", W.mayaB, 8, 57_001, { coin_amount: "100000000000" }),
        { ...trade("buy", fresh, 7, start - 1), checkpoint: 56_998, presale_id: null, coin_type: QUOTE },
        onCurve(start, "buy", fresh, 3, 57_002),
        onCurve(start, "buy", fresh, 2, 57_003),
        onCurve(start - 2, "buy", W.leo, 1, 57_004),
        onCurve(start, "sell", W.leo, 30, 57_005, { coin_amount: "25000000000" }),
      ],
    });
    assert.equal((await cachedOk(await cachedHolders(path))).insights, undefined);
    const page = await cachedOk(await cachedHolders(query));
    assert.deepEqual(page.insights?.buyers_today, { since_ms: start, wallets: 2, new_to_blast: 1 });
    const ranked = (traders: NonNullable<HomeHoldersPage["insights"]>["public_traders"] | undefined) =>
      traders?.map(t => [t.actor.type === "account" ? t.actor.callsign : t.actor.address, t.bought_usd, t.sold_usd, t.holding_usd, t.pnl_usd]);
    // A reader from before all_traders gets the accounts that share their portfolio only.
    assert.deepEqual(ranked(page.insights?.public_traders), [["maya", "4.00", "8.00", "0.00", "4.00"]]);
    // With it, leo's wallet ranks first, unnamed: $1 in, $30 out. The fresh wallet holds no balance row for what it
    // bought (a transfer out), so its cost is unknown and it is not ranked.
    const everyone = await cachedOk(await cachedHolders(query + "&all_traders=1"));
    assert.deepEqual(ranked(everyone.insights?.public_traders), [[W.leo, "1.00", "30.00", "0.00", "29.00"], ["maya", "4.00", "8.00", "0.00", "4.00"]]);
    assert.deepEqual(everyone.insights?.public_traders?.[0]?.actor, { type: "address", address: W.leo, short: shortAddress(W.leo) });
    assert.ok(!JSON.stringify(everyone).includes("leo"), "a private portfolio's wallet never joins its callsign");
    assert.deepEqual(ranked((await cachedOk(await cachedHolders(query))).insights?.public_traders), ranked(page.insights?.public_traders),
      "the cache keeps the two rankings apart");
    assert.equal((await holders(query + "&all_traders=0")).status, 400);
    assert.equal((await cachedOk(await holders(query, false))).insights, null);
    assert.equal((await holders(query + "&insights=1")).status, 400);
    assert.equal((await holders(path + "&insights=0")).status, 400);
    await graduateCurve(admin);
    assert.deepEqual((await read())?.public_traders, page.insights?.public_traders);
    await seedChainRead(admin, { coin_balances: [{ coin_type: CURVE, owner: W.mayaA, balance: "1", updated_checkpoint: 57_006 }] });
    assert.deepEqual((await read())?.public_traders, []);
    setNow(start + DAY - 1);
    assert.equal((await cachedHolders(query)).headers.get("cache-control"), "no-store");
    setNow(start + DAY);
    const next = await cachedOk(await cachedHolders(query));
    assert.deepEqual(next.insights?.buyers_today, { since_ms: start + DAY, wallets: 0, new_to_blast: 0 });
  }, terms, Date.UTC(2026, 0, 15, 12)));

test("public trader totals include live holdings and omit missing costs, unclassified fills and hidden portfolios", { skip }, () =>
  withFixture(async ({ admin, now, holders }) => {
    await launchCurve(admin, now, hex("de02"));
    const path = `?coin=${encodeURIComponent(CURVE)}&insights=1`;
    const read = async () => (await cachedOk(await holders(path))).insights?.public_traders;
    await seedChainRead(admin, {
      prices: [{ coin_type: CURVE, usd_price: "0.02", as_of_ms: now, source: "pool" }],
      activity: [onCurve(now - 100, "buy", W.mayaA, 10, 57_000)],
      coin_balances: [{ coin_type: CURVE, owner: W.mayaB, balance: "250000000000", updated_checkpoint: 57_000 }],
    });
    assert.deepEqual((await read())?.map(t => [t.actor.type === "account" && t.actor.callsign, t.holding_usd, t.pnl_usd]), [["maya", "5.00", "-5.00"]]);
    await graduateCurve(admin);
    await seedChainRead(admin, { activity: [offCurve(now - 50, "sell", W.mayaB, 18, 57_001, { coin_amount: "250000000000" })] });
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE coin_type = $1", [CURVE]);
    assert.deepEqual((await read())?.map(t => [t.holding_usd, t.sold_usd, t.pnl_usd]), [["0.00", "18.00", "8.00"]]);
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [A.maya]);
    assert.deepEqual(await read(), []);
    // Unnamed, her wallets stand alone: one bought what the other sold, so neither has a whole ledger.
    assert.deepEqual((await cachedOk(await holders(path + "&all_traders=1"))).insights?.public_traders, []);
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [A.maya]);
    await admin.query("UPDATE blast_infra_fixture.activity SET usd_value = NULL WHERE checkpoint = 57000");
    assert.deepEqual(await read(), []);
    await admin.query("UPDATE blast_infra_fixture.activity SET usd_value = 10, event_slot = 4294967295, venue = 'cetus' WHERE checkpoint = 57000");
    await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint = 57001");
    assert.deepEqual(await read(), []);
  }, terms, Date.UTC(2026, 0, 15, 12)));

test("General scanner resolves Blast coin and pool identities through the replica", { skip }, () =>
  withFixture(async ({ replica, now }) => {
    const { scannerMarket } = await import("../telegram/scanner/market.ts");
    for (const key of [ORBIT, POOL_ID, ORBIT_ID]) {
      const coin = await scannerMarket(replica, key, now);
      assert.equal(coin?.type, ORBIT);
      assert.equal(coin?.market.windows["24h"].buys, 5);
      assert.equal(coin?.market.windows["24h"].sells, 1);
    }
    assert.equal(await scannerMarket(replica, QUOTE, now), null);
  }),
);

test("all_traders ranks a wallet that traded before its account was named on its own, unnamed; past the row cap nothing is ranked", { skip }, () =>
  withFixture(async ({ admin, now, holders }) => {
    await launchCurve(admin, now, hex("de02"));
    const read = async (query: string) => (await cachedOk(await holders(`?coin=${encodeURIComponent(CURVE)}&insights=1${query}`))).insights?.public_traders;
    const ranked = (traders: Awaited<ReturnType<typeof read>>) =>
      traders?.map(t => [t.actor.type === "account" ? t.actor.callsign : t.actor.address, t.bought_usd, t.sold_usd, t.holding_usd, t.pnl_usd]);
    await seedChainRead(admin, { activity: [
      onCurve(now - 100, "buy", W.anon, 10, 57_000), onCurve(now - 90, "sell", W.anon, 20, 57_001, { coin_amount: "250000000000" }),
      onCurve(now - 80, "buy", W.mayaA, 4, 57_002), onCurve(now - 70, "sell", W.mayaA, 6, 57_003, { coin_amount: "100000000000" }),
    ] });
    // Maya started sharing between her buy and her sale: neither is hers to show, but the wallet's own record is.
    await admin.query("UPDATE social_accounts SET sharing_since = $1 WHERE account_id = $2", [new Date(now - 75), A.maya]);
    const early = await read("&all_traders=1");
    assert.deepEqual(ranked(early), [[W.anon, "10.00", "20.00", "0.00", "10.00"], [W.mayaA, "4.00", "6.00", "0.00", "2.00"]]);
    assert.ok(!JSON.stringify(early).includes("maya"));
    assert.deepEqual(await read(""), [], "a reader from before all_traders still sees no account for it");
    await admin.query("UPDATE social_accounts SET sharing_since = $1 WHERE account_id = $2", [new Date(now - 400 * DAY), A.maya]);
    assert.deepEqual(ranked(await read("&all_traders=1")), [[W.anon, "10.00", "20.00", "0.00", "10.00"], ["maya", "4.00", "6.00", "0.00", "2.00"]]);
    // 20,000 more rows: past the cap.
    await admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,quote_type,quote_amount,coin_amount,usd_value,venue)
      SELECT 57004 + n, 777, 1, 0, $1::bigint - 1000 + n % 900, 'cap' || n, 'trade_buy', 'market', $2, $2, $3, $4, 1000000, 25000000000, '1.00', 'blast_curve'
      FROM generate_series(1, 20000) n`, [now, hex("cafe"), CURVE, QUOTE]);
    assert.equal(await read("&all_traders=1"), null);
    assert.equal(await read(""), null);
  }, terms, Date.UTC(2026, 0, 15, 12)));
