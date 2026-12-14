import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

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
import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HomeChartTradesPage, HomeCoinMarket, HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { HOLDER_WHYS_PLAIN_SQL, HOLDER_WHYS_SQL } from "@blast/server/modules/social/home/holders.ts";
import { createSocialHomeRoutes } from "@blast/server/modules/social/home/route.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";
import { installRuntimeConfig } from "../../../../test/fixtures/config/runtime-config.ts";
import { readHomeTerms } from "./runtime.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";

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
  now: number;
  admin: ReturnType<typeof createPool>;
  activity: readonly ChainActivityRow[];
  market(query: string, trades?: boolean): Promise<Response>;
  holders(query: string, trades?: boolean): Promise<Response>;
  cachedMarket(query: string): Promise<Response>;
  cachedHolders(query: string): Promise<Response>;
  holdersSql(query: string): Promise<readonly { sql: string; params: readonly unknown[] }[]>;
  scansOf(statements: readonly { sql: string; params: readonly unknown[] }[], relation: string): Promise<number>;
  trades(query: string, shown?: boolean): Promise<Response>;
  mine(callsign: string | null, query: string): Promise<Response>;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>, termsSource: PresaleTermsReader = terms): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const now = Date.now();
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
    const common = { database: () => replica, ledgerDatabase: () => autocommitReader(webPool, "social"), wallets: accounts, config: reader.getSocialConfig, now: () => now, terms: termsSource };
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
    const tracked = `?coin=${encodeURIComponent(INDEXED_POOL_COINS[0]!.coinType)}`;
    assert.equal((await market(tracked)).status, 404);
    assert.equal((await trades(`${tracked}&from_ms=${now - HOUR}&to_ms=${now}`)).status, 404);
  }));

test("chart returns are opt-in, use the cutoff price and leave daily pressure unchanged", { skip }, () =>
  withFixture(async ({ admin, now, market, cachedMarket }) => {
    const returns = `${coin}&returns=1`;
    assert.equal((await (await market(returns)).json()).change_7d_bps, null);
    const cutoff = now - 7 * DAY;
    const bucket = Math.floor(cutoff / (5 * MINUTE)) * 5 * MINUTE;
    await seedChainRead(admin, { price_history: [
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

test("gap 3: holders carry their basis by the portfolio's rule; a named account only when it shares its portfolio", { skip }, () =>
  withFixture(async ({ holders }) => {
    const page = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    const byKey = new Map(page.holders.map((holder) => [holder.actor.type === "account" ? holder.actor.callsign : holder.actor.address, holder]));
    assert.deepEqual([...byKey.keys()], [W.anon, "maya", "leo"], "largest first, maya's two wallets one holder, the pool left out");
    // Maya: 1,000 claimed for $40, +500 for $20 (1,500 for $60), −250 sold at average ($50 left), +100 for $4: 1,350 held for $54.
    const maya = byKey.get("maya")!;
    assert.deepEqual([maya.balance, maya.basis_usd, maya.basis_complete, maya.value_usd, maya.average_entry_usd], ["1350000000000", "54.00", true, "67.50", "0.04"]);
    assert.deepEqual([maya.pnl_usd, maya.pnl_multiple], ["13.50", "1.2500"]);
    // Leo keeps his portfolio private: no figures, never derived from his name.
    const leo = byKey.get("leo")!;
    assert.deepEqual([leo.basis_usd, leo.basis_complete, leo.pnl_usd, leo.average_entry_usd], [null, false, null, null]);
    assert.equal(leo.value_usd, "12.50", "his balance's value is public");
    // The anonymous wallet: chain data, answered. It holds exactly what it bought; the trades past the watermark do not count.
    const anon = byKey.get(W.anon)!;
    assert.deepEqual([anon.basis_usd, anon.basis_complete, anon.value_usd, anon.pnl_usd, anon.pnl_multiple], ["1500.00", true, "1875.00", "375.00", "1.2500"]);
    assert.equal(anon.share_bps, 0);
  }));

test("parity: a named holder's why is its latest active why on its own post about the coin, whatever its portfolio setting", { skip }, () =>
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
    // Maya's newest; leo's though his portfolio is private; the anonymous wallet has none.
    assert.deepEqual([...whyOf], [[W.anon, null], ["maya", "Adding on the breakout"], ["leo", "Leo's case"]]);
    // While trading is hidden, a why on a trade is no thesis: maya's commit why is the line, leo has none.
    const hiddenPage = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`, false), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(hiddenPage.holders.map((holder) => holder.why), [null, "Early to the team", null]);
    // A deleted why is none; the next newest is the line.
    await admin.query("UPDATE social_whys SET state = 'deleted', deleted_at = now() WHERE why_id = $1", [uuid(0xc2)]);
    const after = await ok<HomeHoldersPage>(await holders(`${coin}&limit=10`), "home-holders-page", "public, s-maxage=10");
    assert.deepEqual(after.holders.map((holder) => holder.why), [null, "Early to the team", "Leo's case"]);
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

test("creator=1: a curve coin answers its launcher's trades, filling or graduated; a coin nobody launched here has none, an unknown one is not found", { skip }, () =>
  withFixture(async ({ admin, now, trades }) => {
    const launcher = hex("de02");
    const claimer = hex("de03");
    await launchCurve(admin, now, launcher, claimer);
    await seedChainRead(admin, { activity: [onCurve(now - HOUR, "buy", launcher, 20, 57_000), onCurve(now - HOUR, "sell", launcher, 15, 57_001), onCurve(now - HOUR, "buy", claimer, 9, 57_002), onCurve(now - HOUR, "buy", W.anon, 30, 57_003)] });
    const span = `&from_ms=${now - DAY}&to_ms=${now}&creator=1`;
    const sides = async (coinType: string) => (await ok<HomeChartTradesPage>(await trades(`?coin=${encodeURIComponent(coinType)}${span}`), "home-chart-trades-page")).trades.map((row) => [row.side, row.usd]);
    const launched = [["sell", "15.00"], ["buy", "20.00"]];
    assert.deepEqual(await sides(CURVE), launched, "the launcher's, not the wallet that claimed the creator's rights");
    await graduateCurve(admin);
    assert.deepEqual(await sides(CURVE), launched);
    const tracked = INDEXED_POOL_COINS[0]!.coinType;
    await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
      VALUES ($1,9,$2,$2,'{}',$3,41000,$4,1000000000000,0)`, [tracked, launcher, INDEXED_POOL_COINS[0]!.poolKey, now - DAY]);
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
       reactions. Leo's post has none, which must read as 0 rather than null: he has a why. */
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
