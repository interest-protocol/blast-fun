import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRICE_ALERT_COIN_LIMIT, PRICE_ALERT_LIMIT, PRICE_ALERT_REACHED_MAX, priceAlertSchema, priceAlertsSchema, type PriceAlert, type PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { FIXTURE_PRESALE_ID, FIXTURE_SALE_COIN_TYPE, rebuildChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { advanceWatermark, urlAs, useFixtureClock } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { readListedCoinMarkets } from "../coin-theses/coins.ts";
import { createPriceAlertRoutes } from "./route.ts";
import { putAlert, readWaitingAlerts, readWaitingCoins, saveChecks, WATCH_ROWS, type CheckedAlert } from "./store.ts";
import { readSupplyNow } from "./supply.ts";
import { readListedBefore, readMark } from "./walk.ts";
import { createPriceAlertWatch, PRICE_ALERT_TICK_MS, readTradedCoins, type WatchLimits } from "./watch.ts";

/** The price alert routes and the watch over the web migrations, as `blast_web`, with a blast-infra that serves a list of trades. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const BASE = "/api/social/me/price-alerts";
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 8, statementTimeoutMs: 10_000 };
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 20, 9, 30, 20);
const LEAF = listedType("LEAF");
/** The pool its chart shows. */
const LEAF_POOL = `cetus:0x${"a9".padStart(64, "0")}`;
/** Whole LEAF in circulation: a price of 0.001 SUI at $2 is a $2M market cap. */
const LEAF_SUPPLY = 1_000_000_000n;
const PEOPLE = ["kai", "nova"];

/** One SUI changes hands in each, unless `atoms` says otherwise. `unpriced` when the engine had no dollar value for it. */
type Trade = Readonly<{ at: number; price: number; atoms?: number; unpriced?: true }>;
type Answer = Readonly<{ status: number; body: unknown; code: string | undefined }>;

class World {
  now = START;
  trades: Trade[] = [];
  /** SUI's dollar price from each time on. */
  sui: (readonly [at: number, usd: number])[] = [[START - HOUR, 2]];
  /** The paths that do not answer. */
  down: RegExp | null = null;
  /** How far each engine in turn is behind; one that is level answers the rest. */
  behind: number[] = [];
  /** Whole LEAF in circulation, null while that is not known. */
  supply: bigint | null = LEAF_SUPPLY;
  /** The checkpoints that the replica has: one for each trade, and the tip, unless a test says otherwise. */
  headers: (readonly [checkpoint: number, ms: number])[] | null = null;
  /** The first checkpoint whose trades the engine did not archive. */
  cut = 0;
  /** Whether the engine serves its newest page whatever is asked for. */
  repeat = false;
  /** The trade pages asked for. */
  pages = 0;
  /** Runs before each trade answer. */
  before: () => Promise<void> = async () => undefined;
  readonly admin: Pool;
  readonly web: Pool;
  /** Runs before each save. */
  saving: () => Promise<void> = async () => undefined;
  readonly routes: ReturnType<typeof createPriceAlertRoutes>;
  watch!: ReturnType<typeof createPriceAlertWatch>;

  constructor(admin: Pool, web: Pool) {
    this.admin = admin;
    this.web = web;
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
      database: this.#database,
      coinsOf: this.#coinsOf,
      circulatingNow: async () => (this.supply === null ? null : String(this.supply * 10n ** 9n)),
      now: () => this.now,
    });
    this.restart();
  }

  #database = () => autocommitReader(this.web, "social", { label: "test" });

  #coinsOf = (coinTypes: readonly string[]) => readListedCoinMarkets(this.#database(), coinTypes, {
    // An answer from minutes ago, which no alert may be set by.
    nowMs: this.now, trackedPoolMarket: async () => ({ [LEAF]: { circulatingSupplyAtoms: String(3n * LEAF_SUPPLY * 10n ** 9n) } }),
  });

  /** Another process takes the watch over, which knows only what was saved. */
  restart(limits: Partial<WatchLimits> = {}) {
    this.watch = createPriceAlertWatch({
      waitingCoins: () => readWaitingCoins(this.#database()),
      waitingAlerts: (coinType, after, limit) => readWaitingAlerts(this.#database(), coinType, after, limit),
      coinOf: async (coinType) => (await this.#coinsOf([coinType])).get(coinType) ?? null,
      // Every coin counts as traded, so each tick reads it. Which ones did is `readTradedCoins`'s own test.
      replica: () => ({ ...this.#database(), read: (async (sql: string, values: [string[]]) => (sql.includes("unnest")
        ? { rows: values[0].map((coin_type) => ({ coin_type })) }
        : this.#database().read(sql, values))) as unknown as ReadableDatabase["read"] }),
      market: () => ({ origin: "https://infra.test", fetch: async (input) => { await this.before(); return this.#answer(new URL(String(input))); }, now: () => this.now, timeoutMs: 1_000, statusCacheMs: 0, expected: null }),
      save: async (checks) => { await this.saving(); return this.save(checks); },
      limits: { coinsAtOnce: 2, ...limits },
    });
  }

  save = (checks: readonly CheckedAlert[]) => withTransaction(this.web, (transaction) => saveChecks(transaction.forModule("social"), checks));

  #suiAt = (time: number) => this.sui.findLast(([at]) => at <= time)?.[1];

  /** One check of everything that waits, at a time. */
  async tick(at = this.now) {
    this.now = at;
    this.pages = 0;
    await this.admin.query(`UPDATE watermarks SET timestamp_ms_hi_inclusive = ${at}`);
    await this.admin.query(`UPDATE fixture_clock SET now_ms = ${at}`);
    const headers = this.headers ?? [...this.trades.map(({ at: ms }, index) => [index + 1, ms] as const), [this.trades.length + 1, at] as const];
    await this.admin.query("DELETE FROM blast_infra_fixture.checkpoint_headers");
    await this.admin.query("INSERT INTO blast_infra_fixture.checkpoint_headers SELECT checkpoint, checkpoint::text, ms FROM unnest($1::bigint[], $2::bigint[]) AS header(checkpoint, ms)",
      [headers.map(([checkpoint]) => checkpoint), headers.map(([, ms]) => ms)]);
    await this.watch.tick(new AbortController().signal);
    await this.watch.settled();
  }

  /** `GET /v1/{coins,pools}/…/trades`: newest first, before a cursor. */
  #answer(url: URL): Response {
    this.pages += 1;
    if (this.down?.test(url.pathname)) return Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });
    const [kind, venue, id] = url.pathname.split("/").slice(2);
    const poolKey = kind === "pools" ? `${venue}:${id}` : `cetus:0x${"c".repeat(64)}`;
    const through = this.now - (this.behind.shift() ?? 0);
    const before = this.repeat ? Infinity : Number(url.searchParams.get("before")?.split(":")[0] ?? Infinity);
    const trades = this.trades.filter(({ at }) => at <= through)
      .map((trade, index) => [index + 1, trade] as const).filter(([checkpoint]) => checkpoint < before && checkpoint >= this.cut).reverse()
      .slice(0, Number(url.searchParams.get("limit")))
      .map(([checkpoint, { at, price, atoms = 1e9, unpriced }]) => ({
        cursor: `${checkpoint}:0:0:0`, checkpoint, timestamp_ms: at, digest: "1".repeat(44), pool_key: poolKey, venue: poolKey.split(":")[0],
        trader: null, side: "buy", kind: "swap", quote: SUI_COIN_TYPE, quote_amount: String(atoms), meme_amount: "1", price: String(price), market_cap: null, inputs: null, usd: unpriced ? null : { price: String(this.#suiAt(at)! * 10), expo: -1, publish_time: 1, age_ms: 0 },
        volume_usd: unpriced ? null : exactText({ n: BigInt(this.#suiAt(at)! * 10) * BigInt(atoms), scale: 10 }), labels: [],
        venue_swap: { amount_in: "1", amount_out: "1", ref_amount: poolKey.startsWith("cetus") ? "0" : null, before_sqrt_price: "1", after_sqrt_price: "1", a_to_b: true },
      }));
    return Response.json({
      trades, ...(this.cut && trades.length < Number(url.searchParams.get("limit")) ? { archived_before: `${this.cut}:0:0:0` } : {}), provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1 + this.trades.filter(({ at }) => at <= through).length, timestamp_ms: through, observed_ms: this.now, lag_ms: this.now - through },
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
    const answer = await this.call(as, "GET");
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return priceAlertsSchema.parse(answer.body);
  }

  /** When each alert was reached, by its level. */
  async reached(as = "kai") {
    return Object.fromEntries((await this.read(as)).alerts.map(({ level, reached_ms }) => [level, reached_ms]));
  }

  /** What the page posts once it showed the crossings it read. */
  async see(alerts: readonly PriceAlert[], as = "kai") {
    const answer = await this.call(as, "POST", "/seen", { alerts: alerts.map(({ alert_id, reached_ms }) => ({ alert_id, reached_ms })) });
    assert.equal(answer.status, 204, JSON.stringify(answer.body));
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
    world.trades = [{ at: START - 10 * MINUTE, price: 0.002 }];
    await run(world);
  } finally {
    await Promise.all([admin.end(), web.end()]);
    await database.drop();
  }
}

test("one trade that touched the level is found once, shown once, and stays listed", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  assert.deepEqual(set, {
    alert_id: set.alert_id, coin: { coin_type: LEAF, presale_id: null, symbol: "LEAF", name: "Leaf", icon_url: "https://pictures.test/leaf.png", quote_type: SUI_COIN_TYPE, quote_symbol: "SUI" },
    unit: "market_cap_usd", direction: "above", level: "4800000", coin_count: "1000000000", armed_ms: START, reached_ms: null, trades_lost: false, seen: false,
  });
  // 0.0023 SUI is $4.6M: not there yet.
  world.trades.push({ at: START + 2 * MINUTE, price: 0.0023 });
  await world.tick(START + 5 * MINUTE);
  assert.deepEqual(await world.read(), { alerts: [set], up_to_date: true });

  // One trade at $4.9M, and back a second later.
  const spike = START + 9 * MINUTE;
  world.trades.push({ at: spike, price: 0.00245 }, { at: spike + SECOND, price: 0.002 });
  await world.tick(START + 20 * MINUTE);
  const hit = { ...set, reached_ms: spike };
  assert.deepEqual(await world.read(), { alerts: [hit], up_to_date: true });
  await world.tick();
  assert.equal(world.pages, 0, "nothing waits, so nothing is read");
  assert.deepEqual(await world.read(), { alerts: [hit], up_to_date: true }, "again until a page showed it");

  await world.see([hit], "nova");
  assert.equal((await world.read()).alerts[0]!.seen, false, "only its owner marks it");
  world.now += 31 * DAY;
  assert.deepEqual(await world.read(), { alerts: [hit], up_to_date: true }, "nobody was told yet, however long ago it was");
  await world.see([hit]);
  assert.deepEqual(await world.read(), { alerts: [], up_to_date: true });
}));

test("only trades after the alert was set count, to the millisecond", { skip }, () => withWorld(async (world) => {
  world.trades.push({ at: START - 2, price: 0.003 }, { at: START - 1, price: 0.002 });
  await world.set();
  await world.tick(START + 5 * SECOND);
  assert.deepEqual(await world.reached(), { 4800000: null });
  // Set while the coin's check has read further than this alert's start: it is judged from its own start.
  world.now += SECOND;
  const armed = world.now;
  await world.set({ level: "5000000" });
  world.trades.push({ at: armed + 1, price: 0.0026 }, { at: armed + 2, price: 0.002 });
  await world.tick(armed + 5 * SECOND);
  assert.deepEqual(await world.reached(), { 4800000: armed + 1, 5000000: armed + 1 });
}));

test("an alert set while its coin is being checked misses nothing", { skip }, () => withWorld(async (world) => {
  await world.set({ level: "9000000" });
  world.now += 2 * MINUTE;
  world.before = async () => {
    world.before = async () => undefined;
    await world.set({ level: "4800000" });
    world.trades.push({ at: world.now + 1, price: 0.003 }, { at: world.now + 2, price: 0.002 });
    world.now += SECOND;
  };
  await world.tick();
  await world.tick(world.now + PRICE_ALERT_TICK_MS);
  assert.equal((await world.reached())[4800000], START + 2 * MINUTE + 1);
}));

test("moving an alert starts again from now, and the same values change nothing", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.trades.push({ at: START + 2 * MINUTE, price: 0.0025 }, { at: START + 3 * MINUTE, price: 0.002 });
  world.now = START + 5 * MINUTE;
  // Moved below the spike before anything found it: the spike is not the new line's.
  const moved = await world.set({ level: "4500000" }, set.alert_id);
  assert.equal(moved.armed_ms, world.now);
  await world.tick(world.now + 2 * MINUTE);
  assert.deepEqual(await world.reached(), { 4500000: null });
  assert.deepEqual(await world.set({ level: "4500000.0" }, set.alert_id), moved);

  // Moved while its coin was being checked: what the check found was the old line's.
  world.trades.push({ at: world.now + SECOND, price: 0.0023 }, { at: world.now + 2 * SECOND, price: 0.002 });
  world.before = async () => { world.before = async () => undefined; await world.set({ level: "4400000" }, set.alert_id); };
  await world.tick(world.now + MINUTE);
  assert.deepEqual(await world.reached(), { 4400000: null });

  world.trades.push({ at: world.now + SECOND, price: 0.0023 });
  await world.tick(world.now + MINUTE);
  const reached = (await world.read()).alerts[0]!;
  assert.ok(reached.reached_ms);
  assert.deepEqual(await world.set({ level: "4400000" }, set.alert_id), reached, "a repeated request does not arm it again");
  assert.equal((await world.set({ level: "4700000" }, set.alert_id)).reached_ms, null);

  assert.equal((await world.call("kai", "PUT", `/${set.alert_id}`, { coin_type: FIXTURE_SALE_COIN_TYPE, unit: "price_quote", direction: "above", level: "1" })).code, "invalid_request");
  assert.equal((await world.call("nova", "PUT", `/${set.alert_id}`, { coin_type: LEAF, unit: "price_usd", direction: "above", level: "1" })).code, "not_found");
  assert.equal((await world.call("nova", "DELETE", `/${set.alert_id}`)).status, 204);
  assert.equal((await world.read()).alerts.length, 1, "nobody else removes it");
  assert.equal((await world.call("kai", "DELETE", `/${set.alert_id}`)).status, 204);
  assert.deepEqual(await world.read(), { alerts: [], up_to_date: true });
}));

test("SUI's price alone reaches nothing, and the next trade counts at its own rate", { skip }, () => withWorld(async (world) => {
  await world.set();
  await world.set({ unit: "price_usd", level: "0.0048" });
  world.sui.push([START + 30 * SECOND, 3], [START + 90 * SECOND, 2]);
  await world.tick(START + MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: null, "0.0048": null }, "SUI rose for a while, and nobody traded");
  world.trades.push({ at: START + 2 * MINUTE, price: 0.002 });
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: null, "0.0048": null }, "it is back at $2");
  world.sui.push([START + 3 * MINUTE, 3]);
  world.trades.push({ at: START + 4 * MINUTE, price: 0.002 }, { at: START + 5 * MINUTE, price: 0.002 });
  await world.tick(START + 6 * MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: START + 4 * MINUTE, "0.0048": START + 4 * MINUTE });
}));

test("every trade is judged however many came since, in the first minute and after days", { skip }, () => withWorld(async (world) => {
  const quiet = (from: number, count: number, step: number) => Array.from({ length: count }, (_, index) => ({ at: from + index * step, price: 0.002 }));
  // A spike right after it was set, then more trades than several pages hold.
  await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 }, ...quiet(START + 2 * SECOND, 1_500, 20));
  await world.tick(START + 40 * SECOND);
  assert.deepEqual(await world.reached(), { 4800000: START + SECOND });
  assert.equal(world.pages, 10);

  // The watch was off for days. The first dip counts, and what was reached is saved once.
  world.now = START + HOUR;
  await world.set({ direction: "below", level: "3000000" });
  const [first, second] = [START + 2 * DAY, START + 4 * DAY];
  world.trades.push(...quiet(START + 2 * HOUR, 900, 10 * MINUTE), { at: first, price: 0.0014 }, { at: second, price: 0.0013 });
  world.trades.sort((left, right) => left.at - right.at);
  world.restart();
  await world.tick(START + 7 * DAY);
  assert.equal((await world.reached())[3000000], first);
}));

test("a market cap is one fixed price from when it is set, whatever is burned or unlocked since", { skip }, () => withWorld(async (world) => {
  // $4.8M with a billion coins is 0.0024 SUI a coin.
  const set = await world.set();
  world.supply = LEAF_SUPPLY / 2n;
  world.trades.push({ at: START + 20 * SECOND, price: 0.0023 }, { at: START + 30 * SECOND, price: 0.0024 }, { at: START + 31 * SECOND, price: 0.002 });
  // Set again with the same values it keeps its price, and moved it takes the coins there are now.
  assert.deepEqual(await world.set({}, set.alert_id), set);
  assert.equal((await world.set({ level: "4900000" })).coin_count, "500000000");
  world.supply = null;
  assert.deepEqual(await world.set({}, set.alert_id), set);
  const refused = await world.call("kai", "PUT", `/${set.alert_id}`, { coin_type: LEAF, unit: "market_cap_usd", direction: "above", level: "4700000" });
  assert.deepEqual([refused.status, refused.code], [422, "price_alert_no_supply"]);
  assert.equal((await world.set({ unit: "price_usd", level: "0.0047" })).coin_count, "1");
  await world.tick(START + 40 * SECOND);
  assert.deepEqual(await world.reached(), { 4800000: START + 30 * SECOND, 4900000: null, "0.0047": START + 30 * SECOND });
}));

test("a finished sale's coin takes no level in dollars, and says why", { skip }, () => withWorld(async (world) => {
  for (const unit of ["price_usd", "market_cap_usd"]) {
    const refused = await world.call("kai", "PUT", `/${randomUUID()}`, { coin_type: FIXTURE_SALE_COIN_TYPE, unit, direction: "above", level: "1" });
    assert.deepEqual([refused.status, refused.code], [422, "price_alert_no_dollars"]);
  }
  await world.set({ coin_type: FIXTURE_SALE_COIN_TYPE, unit: "price_quote", level: "1" });
}));

test("a price in the coin it trades in names that coin, which is not always SUI", { skip }, () => withWorld(async (world) => {
  const { coin } = await world.set({ coin_type: listedType("vaultBTC"), unit: "price_quote", level: "1" });
  assert.deepEqual([coin.quote_type, coin.quote_symbol], [USDC_COIN_TYPE, "USDC"]);
  assert.deepEqual((await world.read()).alerts[0]!.coin, coin);
}));

test("the coins in circulation are the replica's only while it is at the tip", { skip }, () => withWorld(async (world) => {
  const coinType = `0x${"d".repeat(64)}::coin::COIN`;
  // 12,345 were made, and 45 of them burned.
  await world.admin.query("INSERT INTO coins (coin_type, decimals, launcher, created_checkpoint, created_at_ms, currency_supply, balance_0x0) VALUES ($1, 9, '0x1', 1, 1, 12345, 45)", [coinType]);
  const at = async (now: number) => {
    await world.admin.query(`UPDATE fixture_clock SET now_ms = ${now}`);
    return readSupplyNow(autocommitReader(world.web, "social", { label: "test" }), coinType);
  };
  assert.deepEqual([await at(START), await at(START + MINUTE)], ["12300", null]);
}));

test("pages from engines at different points leave no gap", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  // The crossing is on the second page, which an engine answers that has not seen it.
  world.trades.push({ at: START + 10 * SECOND, price: 0.003 }, ...Array.from({ length: 12 }, (_, index) => ({ at: START + (20 + index) * SECOND, price: 0.002 })));
  world.behind = [0, ...Array.from({ length: 4 }, () => 2 * MINUTE - 5 * SECOND)];
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual([world.pages, await world.checkedMs(set.alert_id)], [5, START]);
  await world.tick();
  assert.deepEqual(await world.reached(), { 4800000: START + 10 * SECOND });
}));

test("an alert goes on without the trades that were archived, and says so", { skip }, () => withWorld(async (world) => {
  const old = await world.set({ level: "9000000" });
  world.now = START + HOUR;
  await world.set();
  // All before this trade was archived, which ended before the newer alert was set.
  world.trades.push({ at: START + 30 * MINUTE, price: 0.002 }, { at: START + HOUR + MINUTE, price: 0.003 });
  world.cut = 3;
  await world.tick(START + HOUR + 2 * MINUTE);
  assert.deepEqual((await world.read()).alerts.map(({ level, reached_ms, trades_lost }) => [level, reached_ms, trades_lost]).toSorted(), [["4800000", START + HOUR + MINUTE, false], ["9000000", null, true]]);
  assert.deepEqual([await world.checkedMs(old.alert_id), (await world.read()).up_to_date], [world.now, true]);
  world.trades.push({ at: world.now + SECOND, price: 0.005 });
  await world.tick(world.now + 2 * SECOND);
  const reached = (await world.read()).alerts.find(({ alert_id }) => alert_id === old.alert_id)!;
  assert.deepEqual([reached.reached_ms, reached.trades_lost], [world.now - SECOND, true]);
  assert.equal((await world.set({ level: "8000000" }, old.alert_id)).trades_lost, false, "set anew, it needs none of them");
}));

test("a long way back is read over several turns, and newer alerts go on meanwhile", { skip }, () => withWorld(async (world) => {
  const limits = { pagesATurn: 3, page: 50 };
  world.restart(limits);
  await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 }, ...Array.from({ length: 500 }, (_, index) => ({ at: START + MINUTE + index * SECOND, price: 0.002 })));
  world.now = START + HOUR;
  await world.set({ level: "4900000" });
  world.trades.push({ at: world.now + SECOND, price: 0.0025 });
  await world.tick(world.now + 2 * SECOND);
  assert.deepEqual([await world.reached(), world.pages], [{ 4800000: null, 4900000: START + HOUR + SECOND }, 3]);
  let ticks = 0;
  for (; (await world.reached())[4800000] === null && ticks < 12; ticks += 1) {
    // A page that fails, one that is served twice, and another process that takes over cost that turn and not the way.
    world.down = ticks === 2 ? /./ : null;
    world.repeat = ticks === 4;
    if (ticks === 5) world.restart(limits);
    await world.tick();
    assert.ok(world.pages <= 3);
  }
  assert.equal((await world.reached())[4800000], START + SECOND);
}));

test("waiting coins and alerts are read some at a time, every one of them once", { skip }, () => withWorld(async (world) => {
  const count = 2 * WATCH_ROWS;
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms)
    SELECT gen_random_uuid(), $1, coin, 'price_quote', 'above', 1, 1, 0, n FROM (SELECT '0x' || n || '::coin::COIN' AS coin, n FROM generate_series(1, ${count}) n UNION ALL SELECT '0x1::coin::COIN', n FROM generate_series(2, ${count + 1}) n) coins`, [uuid(0xa0)]);
  const reads: number[] = [];
  const web = autocommitReader(world.web, "social", { label: "test" });
  const counted = { read: async (...query: Parameters<typeof web.read>) => { const answer = await web.read(...query); reads.push(answer.rows.length); return answer; } } as typeof web;
  const coins = new Map((await readWaitingCoins(counted)).map(({ coinType, oldestMs }) => [coinType, oldestMs]));
  assert.deepEqual([coins.size, coins.get("0x1::coin::COIN"), coins.get("0x7::coin::COIN"), reads], [count, 1, 7, [WATCH_ROWS, WATCH_ROWS, 0]]);
  const seen = new Set<string>();
  for (let after: string | null = null; ;) {
    const alerts = await readWaitingAlerts(web, "0x1::coin::COIN", after, 700);
    alerts.forEach(({ alertId }) => seen.add(alertId));
    if (alerts.length < 700) break;
    after = alerts.at(-1)!.alertId;
  }
  assert.equal(seen.size, count + 1);
}));

test("a checkpoint is found by its number and by its time, also where the numbers get longer", { skip }, () => withWorld(async (world) => {
  await world.admin.query("DELETE FROM blast_infra_fixture.checkpoint_headers");
  await world.admin.query("INSERT INTO blast_infra_fixture.checkpoint_headers VALUES (8, 'a', 500), (98, 'b', 998), (99, 'c', 999), (100, 'd', 1000), (101, 'e', 1000)");
  const mark = async (...of: Parameters<typeof readMark> extends [unknown, ...infer Rest] ? Rest : never) => { const found = await readMark(autocommitReader(world.web, "social", { label: "test" }), ...of); return found && [found.checkpoint, found.ms]; };
  assert.deepEqual([await mark("checkpoint", 1), await mark("checkpoint", 9), await mark("checkpoint", 99), await mark("checkpoint", 102)], [[8, 500], [98, 998], [99, 999], null]);
  assert.deepEqual([await mark("timestamp_ms", 500), await mark("timestamp_ms", 501), await mark("timestamp_ms", 999), await mark("timestamp_ms", 1000), await mark("timestamp_ms", 1001)], [[8, 500], [98, 998], [99, 999], [100, 1000], null]);
  assert.deepEqual([await mark("newest", 0), await mark("newest", 102)], [[101, 1000], null]);
}));

test("the last trade before an event is found on a curve and in a pool, or in one pool alone", { skip }, () => withWorld(async (world) => {
  const coin = `0x${"a".repeat(64)}::coin::COIN`;
  const [pool, other] = [`0x${"1".repeat(64)}`, `0x${"2".repeat(64)}`];
  const swap = (checkpoint: number, slot: number, event: number, poolId: string) => world.admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume VALUES ($1, $2, $3, $4, 'cetus', $5, $6, $7, 1, NULL)", [checkpoint, slot, event, 10 * checkpoint, poolId, coin, SUI_COIN_TYPE]);
  for (const [checkpoint, slot, event, poolId] of [[99, 0, 1, pool], [100, 2, 9, pool], [100, 2, 10, other], [100, 11, 0, pool]] as const) await swap(checkpoint, slot, event, poolId);
  await world.admin.query(`INSERT INTO blast_infra_fixture.activity SELECT * FROM jsonb_populate_recordset(NULL::blast_infra_fixture.activity,
    (SELECT jsonb_agg(to_jsonb(a) || jsonb_build_object('checkpoint', v.checkpoint, 'timestamp_ms', 10 * v.checkpoint, 'kind', 'trade_buy', 'venue', v.venue, 'coin_type', $1::text, 'tx_slot', 0, 'event_slot', 3))
     FROM (SELECT * FROM blast_infra_fixture.activity LIMIT 1) a, (VALUES (99, 'blast_curve'), (98, 'other')) v(checkpoint, venue)))`, [coin]);
  const before = async (cursor: string, throughMs: number, poolKey?: string) => {
    const found = await readListedBefore(autocommitReader(world.web, "social", { label: "test" }), coin, poolKey ? { poolKey } : { coinType: coin }, cursor, throughMs);
    return found && [found.checkpoint, found.tx_slot, found.event_slot, found.timestamp_ms].map(Number);
  };
  assert.deepEqual(await before("101:0:0:0", 1_000), [100, 11, 0, 1_000]);
  assert.deepEqual(await before("100:11:0:0", 1_000), [100, 2, 10, 1_000]);
  assert.deepEqual(await before("100:11:0:0", 1_000, `cetus:${pool}`), [100, 2, 9, 1_000]);
  assert.deepEqual(await before("100:2:9:0", 1_000), [99, 0, 3, 990], "the curve's own");
  assert.deepEqual(await before("100:2:9:0", 1_000, `cetus:${pool}`), [99, 0, 1, 990]);
  assert.deepEqual(await before("101:0:0:0", 999), [99, 0, 3, 990]);
  assert.equal(await before("99:0:1:0", 990), null, "another venue is on no tape");
}));

test("a check of trades whose times run backwards does not move on", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.trades.push({ at: START + 30 * SECOND, price: 0.002 }, { at: START + 20 * SECOND, price: 0.002 }, { at: START + 40 * SECOND, price: 0.002 });
  await world.tick(START + 2 * MINUTE);
  assert.equal(await world.checkedMs(set.alert_id), START);
}));

test("a trade of a fraction of a cent counts", { skip }, () => withWorld(async (world) => {
  await world.set();
  world.trades.push({ at: START + 30 * SECOND, price: 0.003, atoms: 1_000 }, { at: START + 31 * SECOND, price: 0.002 });
  await world.tick(START + MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: START + 30 * SECOND });
}));

test("an alert moved within the millisecond it was set in is not reached by its old level", { skip }, () => withWorld(async (world) => {
  const { alert_id } = await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 }, { at: START + 2 * SECOND, price: 0.002 });
  world.before = async () => {
    world.before = async () => undefined;
    const { now } = world;
    world.now = START;
    assert.equal((await world.set({ level: "9000000" }, alert_id)).armed_ms, START);
    world.now = now;
  };
  await world.tick(START + 10 * SECOND);
  assert.deepEqual(await world.reached(), { 9000000: null });
}));

test("a check that is saved late takes only an alert that still stands where it began", { skip }, () => withWorld(async (world) => {
  const { alert_id } = await world.set();
  const stored = (await readWaitingAlerts(autocommitReader(world.web, "social", { label: "test" }), LEAF, null, 10))[0]!;
  const late = { alert: stored, checkedMs: START + 90 * SECOND, reachedMs: START + 80 * SECOND, tradesLost: false };
  // Another process checked it further meanwhile, or its owner deleted it and set it again at once, on another coin or with
  // another number of coins in circulation.
  const set = "UPDATE social_price_alerts SET checked_ms = $2, coin_type = $3, coin_count = $4 WHERE alert_id = $1";
  for (const [checkedMs, coinType, coinCount] of [[START + 2 * MINUTE, LEAF, LEAF_SUPPLY], [START, FIXTURE_SALE_COIN_TYPE, LEAF_SUPPLY], [START, LEAF, 7n]] as const) {
    await world.admin.query(set, [alert_id, checkedMs, coinType, coinCount]);
    assert.deepEqual(await world.save([late]), { saved: 0, reached: 0, lost: 0 });
    assert.deepEqual([(await world.reached())[4800000], await world.checkedMs(alert_id)], [null, checkedMs]);
  }
  await world.admin.query(set, [alert_id, START, LEAF, LEAF_SUPPLY]);
  assert.deepEqual(await world.save([late]), { saved: 1, reached: 1, lost: 0 });
  assert.deepEqual([(await world.reached())[4800000], await world.checkedMs(alert_id)], [late.reachedMs, late.checkedMs]);
  await world.save([{ ...late, alert: { ...stored, checkedMs: late.checkedMs }, reachedMs: null }]);
  assert.equal((await world.reached())[4800000], late.reachedMs, "what was reached stays");
}));

test("which coins traded is told from their pools and their curves, to the millisecond", { skip }, () => withWorld(async (world) => {
  const [pooled, curved, other] = ["a", "b", "c"].map((letter) => `0x${letter.repeat(64)}::coin::COIN`) as [string, string, string];
  await world.admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume VALUES (70000, 0, 1, $1, 'cetus', 'pool', $2, $3, 1, NULL)", [START, pooled, SUI_COIN_TYPE]);
  await world.admin.query(`INSERT INTO blast_infra_fixture.activity SELECT * FROM jsonb_populate_recordset(NULL::blast_infra_fixture.activity,
    (SELECT jsonb_agg(to_jsonb(a) || jsonb_build_object('checkpoint', 70000, 'timestamp_ms', $1::bigint, 'kind', 'trade_buy', 'venue', v.venue, 'coin_type', v.coin_type, 'tx_slot', v.slot))
     FROM (SELECT * FROM blast_infra_fixture.activity LIMIT 1) a, (VALUES (901, 'blast_curve', $2::text), (902, 'other', $3::text)) v(slot, venue, coin_type)))`, [START, curved, other]);
  const traded = async (since: number) => (await readTradedCoins(autocommitReader(world.web, "social", { label: "test" }), [pooled, curved, other].map((coin) => [coin, since]))).toSorted();
  assert.deepEqual([await traded(START), await traded(START + 1)], [[pooled, curved], []]);
}));

test("a process that lost its turn while it saved changes nothing the next one found", { skip }, () => withWorld(async (world) => {
  const { alert_id } = await world.set();
  world.trades.push({ at: START + 10 * SECOND, price: 0.002 });
  // It read the trades until here, and its save comes only after another process has gone on for minutes.
  world.saving = async () => {
    world.saving = async () => undefined;
    const { now, watch } = world;
    world.trades.push({ at: START + 3 * MINUTE, price: 0.003 }, { at: START + 4 * MINUTE, price: 0.002 });
    world.restart();
    await world.tick(START + 2 * MINUTE);
    await world.tick(START + 5 * MINUTE);
    world.now = now;
    world.watch = watch;
  };
  await world.tick(START + 90 * SECOND);
  assert.deepEqual([(await world.reached())[4800000], await world.checkedMs(alert_id)], [START + 3 * MINUTE, START + 5 * MINUTE]);
}));

test("a failed page saves nothing, and the next check goes over the same time again", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 }, ...Array.from({ length: 300 }, (_, index) => ({ at: START + MINUTE + index, price: 0.002 })));
  world.before = async () => { if (world.pages === 2) world.down = /./; };
  await world.tick(START + 6 * MINUTE);
  assert.equal(world.pages, 6, "a page of 200 is asked for in ever smaller parts");
  assert.deepEqual([await world.read(), await world.checkedMs(set.alert_id)], [{ alerts: [set], up_to_date: false }, START]);
  world.before = async () => undefined;
  world.down = null;
  world.restart();
  await world.tick();
  assert.deepEqual(await world.reached(), { 4800000: START + SECOND });
}));

test("a trade without a dollar rate reaches no level in dollars, and holds nothing up", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  await world.set({ unit: "price_quote", level: "0.003" });
  world.trades.push({ at: START + SECOND, price: 0.003, unpriced: true });
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual([await world.reached(), await world.checkedMs(set.alert_id)], [{ 4800000: null, "0.003": START + SECOND }, world.now]);
}));

test("a sale's coin and a tracked one are read from their own pool", { skip }, () => withWorld(async (world) => {
  // Whole coins of the sale have other decimals than SUI: this many atoms are past every level here.
  const HIGH = 1e6;
  const set = await world.set({ coin_type: FIXTURE_SALE_COIN_TYPE, unit: "price_quote", level: "1" });
  assert.equal(set.coin.presale_id, FIXTURE_PRESALE_ID);
  world.trades.push({ at: START + 10 * SECOND, price: HIGH }, { at: START + 11 * SECOND, price: 0.000001 });
  await world.tick(START + MINUTE);
  assert.deepEqual(await world.reached(), { 1: START + 10 * SECOND });
  // Every trade of a coin that Blast did not launch would hold those of pools that its chart does not show.
  world.down = /\/coins\//;
  await world.set({ unit: "price_quote", level: "0.003" });
  world.trades.push({ at: world.now + SECOND, price: 0.003 });
  await world.tick(world.now + MINUTE);
  assert.equal((await world.reached())["0.003"], START + MINUTE + SECOND);
}));

test("one read per coin serves every alert on it, and one coin that fails holds up no other", { skip }, () => withWorld(async (world) => {
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms)
    SELECT gen_random_uuid(), account_id, $1, 'price_quote', 'above', 0.003, 1, ${START}, ${START} FROM social_accounts, generate_series(1, ${PRICE_ALERT_LIMIT})`, [LEAF]);
  await world.tick(START + MINUTE);
  assert.equal(world.pages, 1);
  // Nova's are on a coin whose trades do not answer, and on one that was delisted since.
  await world.admin.query("UPDATE social_price_alerts SET coin_type = $1 WHERE account_id = $2", [FIXTURE_SALE_COIN_TYPE, uuid(0xa1)]);
  await world.admin.query("UPDATE social_price_alerts SET coin_type = $1 WHERE account_id = $2 AND alert_id = (SELECT min(alert_id::text)::uuid FROM social_price_alerts WHERE account_id = $2)", [`0x${"9".repeat(64)}::gone::GONE`, uuid(0xa1)]);
  world.down = new RegExp(`/pools/(?!${LEAF_POOL.replace(":", "/")})`);
  world.trades.push({ at: START + 2 * MINUTE, price: 0.004 });
  await world.tick(START + 3 * MINUTE);
  assert.ok((await world.read()).alerts.every(({ reached_ms }) => reached_ms === START + 2 * MINUTE));
  world.now += HOUR;
  const gone = await world.read("nova");
  assert.deepEqual([gone.alerts.length, gone.up_to_date], [PRICE_ALERT_LIMIT, false], "they still show, so nova can remove them");
}));

test("two watches at once find the same crossing", { skip }, () => withWorld(async (world) => {
  await world.set();
  world.trades.push({ at: START + 2 * MINUTE, price: 0.003 }, { at: START + 3 * MINUTE, price: 0.002 });
  await world.admin.query(`UPDATE watermarks SET timestamp_ms_hi_inclusive = ${START + 5 * MINUTE}`);
  world.now = START + 5 * MINUTE;
  const one = world.watch;
  world.restart();
  await Promise.all([one, world.watch].map(async (watch) => { await watch.tick(new AbortController().signal); await watch.settled(); }));
  const answers = await Promise.all([1, 2, 3].map(() => world.read()));
  for (const answer of answers) assert.deepEqual([answer.up_to_date, answer.alerts[0]!.reached_ms], [true, START + 2 * MINUTE]);
}));

test("showing an earlier crossing does not hide the next one", { skip }, () => withWorld(async (world) => {
  const cross = async (alertId?: string, level = "4800000") => {
    const { alert_id } = await world.set({ level }, alertId);
    world.trades.push({ at: world.now + 2 * MINUTE, price: 0.003 }, { at: world.now + 3 * MINUTE, price: 0.002 });
    await world.tick(world.now + 5 * MINUTE);
    const [hit] = (await world.read()).alerts;
    assert.ok(hit?.reached_ms && hit.alert_id === alert_id);
    return hit;
  };
  const first = await cross();
  const second = await cross(first.alert_id, "4900000");
  await world.see([first]);
  assert.deepEqual((await world.read()).alerts, [second], "a slow tab names the crossing it showed");
  await world.see([second]);
  assert.deepEqual((await world.read()).alerts, [{ ...second, seen: true }]);
}));

test("many crossings list the newest, and the next alert set clears the rest", { skip }, () => withWorld(async (world) => {
  const fill = (count: number, reached: string) => world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms, reached_ms)
    SELECT gen_random_uuid(), $1, $2, 'market_cap_usd', 'above', 4800000, 1000000000, ${START}, ${START}, ${reached} FROM generate_series(1, ${count})`, [uuid(0xa0), LEAF]);
  await fill(PRICE_ALERT_LIMIT, String(START + SECOND));
  await fill(PRICE_ALERT_LIMIT, "NULL");
  world.trades.push({ at: START + 2 * MINUTE, price: 0.003 });
  await world.tick(START + 5 * MINUTE);
  const found = await world.read();
  assert.equal(found.alerts.length, PRICE_ALERT_REACHED_MAX);
  assert.ok(found.alerts.every(({ reached_ms }) => reached_ms! > START + SECOND), "the newest");
  await world.see(found.alerts);
  await world.set({ level: "9000000" });
  assert.equal((await world.admin.query("SELECT 1 FROM social_price_alerts")).rowCount, PRICE_ALERT_REACHED_MAX + 1);
}));

test("when nothing checks for a while the list says so", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.now += 2 * MINUTE;
  assert.equal((await world.read()).up_to_date, true);
  world.now += 4 * MINUTE;
  assert.deepEqual(await world.read(), { alerts: [set], up_to_date: false });
  await world.tick();
  assert.equal((await world.read()).up_to_date, true);
}));

test("an id another account took while it was being set answers that account nothing of it", { skip }, () => withWorld(async (world) => {
  const put = { coin_type: LEAF, unit: "market_cap_usd", direction: "above", level: "4800000" } as const;
  const { alert_id } = await world.set(put);
  /** Sets the alert as kai, who removes it from another tab right after the first read, and nova takes its id. */
  const raced = (level: string) => withTransaction(world.web, async (transaction) => {
    const social = transaction.forModule("social");
    let taken = false;
    return putAlert({ ...social, read: async (...read: Parameters<typeof social.read>) => {
      const answer = await social.read(...read);
      if (!taken && read[0].includes("AS mine")) {
        taken = true;
        assert.equal((await world.call("kai", "DELETE", `/${alert_id}`)).status, 204);
        await world.set({ ...put, level: "7000000" }, alert_id, "nova");
      }
      return answer;
    } } as typeof social, uuid(0xa0), alert_id, { ...put, level }, "1000000000", world.now);
  });
  assert.equal((await raced("4800000")).level, "4800000", "what it had when it was asked");
  assert.equal((await world.call("nova", "DELETE", `/${alert_id}`)).status, 204);
  await world.set(put, alert_id);
  await assert.rejects(raced("4900000"), { code: "not_found" });
  assert.equal((await world.read("nova")).alerts[0]!.level, "7000000");
}));

test("two tabs cannot set one alert too many", { skip }, () => withWorld(async (world) => {
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms)
    SELECT gen_random_uuid(), $1, $2, 'price_usd', 'above', 9, 1, ${START}, ${START} FROM generate_series(2, ${PRICE_ALERT_LIMIT})`, [uuid(0xa0), LEAF]);
  const body = { coin_type: LEAF, unit: "price_usd", direction: "above", level: "8" };
  const answers = await Promise.all([1, 2, 3].map(() => world.call("kai", "PUT", `/${randomUUID()}`, body)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 422, 422]);
}));

async function extraAccount(world: World): Promise<string> {
  await world.admin.query("INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at) VALUES ($1, 'did:privy:many', 'many', now(), now())", [uuid(0xaf)]);
  return uuid(0xaf);
}

test("what a request may ask for", { skip }, () => withWorld(async (world) => {
  const put = { coin_type: LEAF, unit: "price_usd", direction: "above", level: "1" };
  for (const level of ["0", "-1", "1e5", "", "01", "0.0"]) {
    assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, { ...put, level })).code, "invalid_request", level);
  }
  assert.equal((await world.call("kai", "PUT", "/not-an-id", put)).code, "invalid_parameter");
  assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, { ...put, coin_type: `0x${"9".repeat(64)}::nobody::NOBODY` })).code, "not_found");
  assert.equal((await world.call("stranger", "GET")).code, "account_required");

  const first = await world.set();
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms)
    SELECT gen_random_uuid(), account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms FROM social_price_alerts, generate_series(2, ${PRICE_ALERT_LIMIT})`);
  assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, put)).code, "price_alert_limit");
  await world.set({ level: "9" }, first.alert_id);
  const theirs = await world.set({}, randomUUID(), "nova");

  // The coin has as many as it can, whoever set them. Those that wait can still be moved, and other coins take more.
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms)
    SELECT gen_random_uuid(), $1, $2, 'price_usd', 'above', 9, 1, ${START}, ${START} FROM generate_series(2, ${PRICE_ALERT_COIN_LIMIT - PRICE_ALERT_LIMIT})`, [await extraAccount(world), LEAF]);
  const refused = await world.call("nova", "PUT", `/${randomUUID()}`, put);
  assert.deepEqual([refused.status, refused.code], [422, "price_alert_coin_limit"]);
  await world.set({ level: "9" }, theirs.alert_id, "nova");
  await world.set({ coin_type: listedType("vaultBTC"), unit: "price_quote" }, randomUUID(), "nova");
}));
