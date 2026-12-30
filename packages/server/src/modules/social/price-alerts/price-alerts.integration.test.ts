import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { PRICE_ALERT_LIMIT, priceAlertSchema, priceAlertsSchema, type PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { FIXTURE_PRESALE_ID, FIXTURE_SALE_COIN_TYPE, rebuildChainRead, seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { advanceWatermark, urlAs, useFixtureClock } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { readListedCoinMarkets } from "../coin-theses/coins.ts";
import { CATCH_UP_DAYS } from "./history.ts";
import { createPriceAlertRoutes } from "./route.ts";

/** The price alert routes over the web migrations, as `blast_web`, with a blast-infra that makes its candles from a list of trades. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const BASE = "/api/social/me/price-alerts";
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 8, statementTimeoutMs: 10_000 };
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Twenty seconds into a minute, so every new alert starts inside one. */
const START = Date.UTC(2026, 11, 20, 9, 30, 20);
const LEAF = listedType("LEAF");
/** Whole LEAF in circulation: a price of 0.001 SUI at $2 is a $2M market cap. */
const LEAF_SUPPLY = 1_000_000_000n;
const PEOPLE = ["kai", "nova"];

type Trade = Readonly<{ at: number; price: number }>;
type Answer = Readonly<{ status: number; body: unknown; code: string | undefined }>;

class World {
  now = START;
  trades: Trade[] = [];
  down = false;
  /** The candle pages asked for, as `interval from`. */
  asked: string[] = [];
  readonly admin: Pool;
  readonly routes: ReturnType<typeof createPriceAlertRoutes>;

  constructor(admin: Pool, web: Pool) {
    this.admin = admin;
    const database = () => autocommitReader(web, "social", { label: "test" });
    this.routes = createPriceAlertRoutes({
      kit: createSocialRouteKit({
        tradingVisible: () => true,
        expectedOrigin: ORIGIN,
        // The bearer token is the callsign: the real verifier has its own tests.
        verifyAccessToken: async (token) => ({ appId: "test", expiration: 0, issuedAt: 0, issuer: "privy.io", sessionId: "s-1", userId: `did:privy:${token}` }),
        limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "price-alerts-fixture-pepper-0123456789" }),
        accounts: new PostgresSocialAccounts(() => web),
        primary: () => web,
      }),
      database,
      coinsOf: (coinTypes) => readListedCoinMarkets(database(), coinTypes, {
        nowMs: this.now, trackedPoolMarket: async () => ({ [LEAF]: { circulatingSupplyAtoms: String(LEAF_SUPPLY * 10n ** 9n) } }),
      }),
      history: {
        database,
        market: () => ({ origin: "https://infra.test", fetch: async (input) => this.#candles(new URL(String(input))), now: () => this.now, timeoutMs: 1_000, statusCacheMs: 0, expected: null }),
        shared: (_key, load) => load(),
      },
      now: () => this.now,
    });
  }

  /** `GET /v1/{coins,pools}/…/candles`: whole candles in `[from, to)`, the newest `limit`, each opening at the last close. */
  #candles(url: URL): Response {
    const interval = url.searchParams.get("interval") as CandleInterval;
    const from = Number(url.searchParams.get("from") ?? 0);
    const to = Number(url.searchParams.get("to") ?? Infinity);
    if (url.pathname.startsWith("/v1/coins/") || url.pathname.startsWith("/v1/pools/")) this.asked.push(`${interval} ${url.searchParams.get("from") ?? "latest"}`);
    if (this.down) return Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });
    const buckets = new Map<number, { open: number; high: number; low: number; close: number; trades: number }>();
    let close: number | undefined;
    for (const { at, price } of this.trades.filter((trade) => trade.at <= this.now).sort((left, right) => left.at - right.at)) {
      const start = candleBucketStart(interval, at);
      const open = buckets.get(start)?.open ?? close ?? price;
      const held = buckets.get(start) ?? { open, high: open, low: open, close: open, trades: 0 };
      buckets.set(start, { open, high: Math.max(held.high, price), low: Math.min(held.low, price), close: price, trades: held.trades + 1 });
      close = price;
    }
    const candles = [...buckets].filter(([start]) => start >= from && start + candleIntervalMs(interval) <= to + candleIntervalMs(interval) && start < to)
      .slice(-Number(url.searchParams.get("limit"))).map(([start, { open, high, low, close: last, trades }]) => ({
        bucket_start: start, interval, open: String(open), high: String(high), low: String(low), close: String(last),
        volume_quote: "1000", volume_meme: "1000", volume_usd: null, buys: trades, sells: 0, trades,
      }));
    return Response.json({
      interval, candles, migration: null,
      provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 70_000, timestamp_ms: this.now, observed_ms: this.now, lag_ms: 0 },
    });
  }

  async call(as: string, method: "GET" | "PUT" | "POST" | "DELETE", path = "", body?: unknown): Promise<Answer> {
    const handler = { GET: this.routes.list, PUT: this.routes.put, POST: this.routes.seen, DELETE: this.routes.remove }[method];
    const response = await handler(new Request(`${ORIGIN}${BASE}${path}`, {
      method,
      headers: { authorization: `Bearer ${as}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), testClient());
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const text = await response.text();
    const parsed = text === "" ? null : (JSON.parse(text) as { error?: { code: string } });
    return { status: response.status, body: parsed, code: parsed?.error?.code };
  }

  async set(put: Partial<PriceAlertPut> = {}, alertId: string = randomUUID(), as = "kai") {
    const answer = await this.call(as, "PUT", `/${alertId}`, { coin_type: LEAF, unit: "market_cap_usd", direction: "above", level: "4800000", ...put });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return priceAlertSchema.parse(answer.body);
  }

  async read(as = "kai") {
    this.asked = [];
    const answer = await this.call(as, "GET");
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return priceAlertsSchema.parse(answer.body);
  }

  /** SUI's dollar price, recorded in its five-minute bucket and, for the last one, as the price now. */
  async sui(...prices: readonly (readonly [at: number, usd: string])[]) {
    await this.admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type = $1", [SUI_COIN_TYPE]);
    const [asOfMs, usd] = prices.at(-1)!;
    await seedChainRead(this.admin, {
      prices: [{ coin_type: SUI_COIN_TYPE, usd_price: usd, as_of_ms: asOfMs, source: "pyth" }],
      price_history: prices.flatMap(([at, price]) => ([["5m", 5 * MINUTE], ["1h", HOUR]] as const).map(([resolution, ms]) =>
        ({ coin_type: SUI_COIN_TYPE, resolution, bucket_ms: Math.floor(at / ms) * ms, usd_price: price, as_of_ms: at, source: "pyth" as const }))),
    });
  }

  checkedMs = async (alertId: string) =>
    Number((await this.admin.query("SELECT checked_ms FROM social_price_alerts WHERE alert_id = $1", [alertId])).rows[0].checked_ms);
}

async function withWorld(run: (world: World) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL_SETTINGS, "price-alerts-test");
  try {
    await rebuildChainRead(admin);
    await useFixtureClock(admin, START);
    await admin.query(advanceWatermark(70_000, 0, "market"));
    await admin.query(`UPDATE watermarks SET timestamp_ms_hi_inclusive = ${START} WHERE pipeline IN ('market', 'presale')`);
    for (const [index, callsign] of PEOPLE.entries()) {
      await admin.query("INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at) VALUES ($1, $2, $3, now(), now())",
        [uuid(0xa0 + index), `did:privy:${callsign}`, callsign]);
    }
    const world = new World(admin, web);
    await world.sui([START - HOUR, "2"]);
    world.trades = [{ at: START - 10 * MINUTE, price: 0.002 }];
    await run(world);
  } finally {
    await Promise.all([admin.end(), web.end()]);
    await database.drop();
  }
}

test("a spike between two reads is found once, shown once, and stays listed", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  assert.deepEqual(set, {
    alert_id: set.alert_id, coin: { coin_type: LEAF, presale_id: null, symbol: "LEAF", name: "Leaf", icon_url: "https://pictures.test/leaf.png" },
    unit: "market_cap_usd", direction: "above", level: "4800000", armed_ms: START, reached_ms: null, seen: false,
  });
  // 0.0023 SUI is $4.6M: not there yet.
  world.trades.push({ at: START + 2 * MINUTE, price: 0.0023 });
  world.now = START + 5 * MINUTE;
  assert.deepEqual(await world.read(), { alerts: [set], up_to_date: true });

  // One trade at $4.9M, and back a second later.
  const spike = START + 9 * MINUTE;
  world.trades.push({ at: spike, price: 0.00245 }, { at: spike + SECOND, price: 0.002 });
  world.now = START + 20 * MINUTE;
  const hit = { ...set, reached_ms: Math.floor(spike / MINUTE) * MINUTE };
  assert.deepEqual(await world.read(), { alerts: [hit], up_to_date: true });
  assert.deepEqual(await world.read(), { alerts: [hit], up_to_date: true }, "again until a page showed it");
  assert.deepEqual(world.asked, [], "nothing waits, so no candles are read");

  assert.equal((await world.call("nova", "POST", "/seen", { alert_ids: [set.alert_id] })).status, 204);
  assert.equal((await world.read()).alerts[0]!.seen, false, "only its owner marks it");
  assert.equal((await world.call("kai", "POST", "/seen", { alert_ids: [set.alert_id] })).status, 204);
  assert.deepEqual(await world.read(), { alerts: [{ ...hit, seen: true }], up_to_date: true });
  world.now += 31 * DAY;
  assert.deepEqual(await world.read(), { alerts: [], up_to_date: true });
}));

test("only trades after the alert was set count, to the second", { skip }, () => withWorld(async (world) => {
  // The spike came ten seconds before the alert, in the same minute.
  world.trades.push({ at: START - 10 * SECOND, price: 0.003 }, { at: START - 9 * SECOND, price: 0.002 });
  const early = await world.set();
  world.now = START + 3 * MINUTE;
  assert.equal((await world.read()).alerts[0]!.reached_ms, null);
  assert.equal(await world.checkedMs(early.alert_id), START + 160 * SECOND, "saved at once, so the seconds are read no more");
  await world.read();
  assert.deepEqual(world.asked, ["1m latest"]);

  // Another spike ten seconds after the next alert, still in its minute.
  const armed = world.now;
  const late = await world.set({ level: "5000000" });
  world.trades.push({ at: armed + 10 * SECOND, price: 0.0026 }, { at: armed + 11 * SECOND, price: 0.002 });
  world.now = armed + 15 * SECOND;
  assert.equal((await world.read()).alerts.find(({ alert_id }) => alert_id === late.alert_id)!.reached_ms, armed + 10 * SECOND);
}));

test("moving an alert starts again from now, and the same values change nothing", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.trades.push({ at: START + 2 * MINUTE, price: 0.0025 }, { at: START + 3 * MINUTE, price: 0.002 });
  world.now = START + 5 * MINUTE;
  // Moved below the spike before anything read it: the spike is not the new line's.
  const moved = await world.set({ level: "4500000" }, set.alert_id);
  assert.equal(moved.armed_ms, world.now);
  world.now += 2 * MINUTE;
  assert.equal((await world.read()).alerts[0]!.reached_ms, null);
  assert.deepEqual(await world.set({ level: "4500000.0" }, set.alert_id), moved);

  world.trades.push({ at: world.now, price: 0.0023 });
  world.now += 2 * MINUTE;
  const reached = (await world.read()).alerts[0]!;
  assert.ok(reached.reached_ms);
  assert.deepEqual(await world.set({ level: "4500000" }, set.alert_id), reached, "a repeated request does not arm it again");
  assert.equal((await world.set({ level: "4700000" }, set.alert_id)).reached_ms, null);

  assert.equal((await world.call("kai", "PUT", `/${set.alert_id}`, { coin_type: FIXTURE_SALE_COIN_TYPE, unit: "price_usd", direction: "above", level: "1" })).code, "invalid_request");
  assert.equal((await world.call("nova", "PUT", `/${set.alert_id}`, { coin_type: LEAF, unit: "price_usd", direction: "above", level: "1" })).code, "not_found");
  assert.equal((await world.call("nova", "DELETE", `/${set.alert_id}`)).status, 204);
  assert.equal((await world.read()).alerts.length, 1, "nobody else removes it");
  assert.equal((await world.call("kai", "DELETE", `/${set.alert_id}`)).status, 204);
  assert.deepEqual(await world.read(), { alerts: [], up_to_date: true });
}));

test("a quiet coin reaches a dollar level when SUI moves, as its price tag does", { skip }, () => withWorld(async (world) => {
  await world.set({ level: "4800000" });
  await world.set({ unit: "price_quote", level: "0.0024" });
  const [dollars, quote] = [START + 40 * MINUTE, START + 90 * MINUTE];
  await world.sui([dollars, "2.5"], [quote, "2"]);
  world.now = START + 2 * HOUR;
  const { alerts } = await world.read();
  assert.equal(alerts.find(({ unit }) => unit === "market_cap_usd")!.reached_ms, dollars);
  assert.equal(alerts.find(({ unit }) => unit === "price_quote")!.reached_ms, null);
}));

test("after days away on a busy coin the first crossing is found, a few days per read", { skip }, () => withWorld(async (world) => {
  const days = CATCH_UP_DAYS + 3;
  const set = await world.set({ direction: "below", level: "3000000" });
  // It trades every ten minutes, so the newest page does not reach back.
  for (let at = START + 10 * MINUTE; at < START + days * DAY; at += 10 * MINUTE) world.trades.push({ at, price: 0.002 });
  const dip = START + (CATCH_UP_DAYS + 1) * DAY + 5 * MINUTE;
  world.trades.push({ at: dip, price: 0.0014 });
  world.now = START + days * DAY;
  await world.sui([START, "2"], [world.now, "2"]);

  const first = await world.read();
  assert.deepEqual([first.up_to_date, first.alerts[0]!.reached_ms], [false, null]);
  assert.ok(await world.checkedMs(set.alert_id) >= START + (CATCH_UP_DAYS - 1) * DAY);
  assert.ok(world.asked.length <= CATCH_UP_DAYS + 2, world.asked.join());
  const second = await world.read();
  assert.deepEqual([second.up_to_date, second.alerts[0]!.reached_ms], [true, Math.floor(dip / MINUTE) * MINUTE]);
}));

test("a sale's coin is read from its own pool", { skip }, () => withWorld(async (world) => {
  const { rows: [sale] } = await world.admin.query("SELECT quote_type FROM chain_read_v1.presales WHERE presale_id = $1", [FIXTURE_PRESALE_ID]);
  assert.ok(sale);
  const set = await world.set({ coin_type: FIXTURE_SALE_COIN_TYPE, unit: "price_quote", level: "1" });
  assert.equal(set.coin.presale_id, FIXTURE_PRESALE_ID);
  world.trades.push({ at: START + 5 * MINUTE, price: 1e6 });
  world.now = START + 10 * MINUTE;
  assert.ok((await world.read()).alerts[0]!.reached_ms);
}));

test("when prices do not answer the alerts still show, and nothing is skipped", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.trades.push({ at: START + 2 * MINUTE, price: 0.003 }, { at: START + 3 * MINUTE, price: 0.002 });
  world.now = START + 5 * MINUTE;
  world.down = true;
  assert.deepEqual(await world.read(), { alerts: [set], up_to_date: false });
  world.down = false;
  assert.ok((await world.read()).alerts[0]!.reached_ms);
}));

test("what a request may ask for", { skip }, () => withWorld(async (world) => {
  const put = { coin_type: LEAF, unit: "price_usd", direction: "above", level: "1" };
  for (const level of ["0", "-1", "1e5", "", "01", "0.0"]) {
    assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, { ...put, level })).code, "invalid_request", level);
  }
  assert.equal((await world.call("kai", "PUT", "/not-an-id", put)).code, "invalid_parameter");
  assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, { ...put, coin_type: `0x${"9".repeat(64)}::nobody::NOBODY` })).code, "not_found");
  assert.equal((await world.call("stranger", "GET")).code, "account_required");

  const first = await world.set();
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, armed_ms, checked_ms)
    SELECT gen_random_uuid(), account_id, coin_type, unit, direction, level, armed_ms, checked_ms FROM social_price_alerts, generate_series(2, ${PRICE_ALERT_LIMIT})`);
  assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, put)).code, "price_alert_limit");
  await world.set({ level: "9" }, first.alert_id);
  await world.set({}, randomUUID(), "nova");
}));
