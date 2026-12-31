import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRICE_ALERT_COIN_LIMIT, PRICE_ALERT_COINS_LIMIT, PRICE_ALERT_LIMIT, PRICE_ALERT_REACHED_MAX, priceAlertSchema, priceAlertsSchema, type PriceAlert, type PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";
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
import { readCheckpointMs } from "./read-back.ts";
import { dropCoin, putAlert, readCoinState, readWaitingCoins, saveTurn, type CoinState, type CoinTurn } from "./store.ts";
import { readSupplyNow } from "./supply.ts";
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
  /** The coin that LEAF trades in, unless its listing's own. */
  quote: string | null = null;
  /** The checkpoints that the replica has: one for each trade, and the tip, unless a test says otherwise. */
  headers: (readonly [checkpoint: number, ms: number])[] | null = null;
  /** The first checkpoint whose trades the engine did not archive. */
  cut = 0;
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

  #coinsOf = async (coinTypes: readonly string[]) => {
    const coins = await this.#listed(coinTypes);
    const leaf = coins.get(LEAF);
    return leaf && this.quote ? new Map([...coins, [LEAF, { ...leaf, quote: { ...leaf.quote, coinType: this.quote, symbol: "OTHER" } }]]) : coins;
  };

  #listed = (coinTypes: readonly string[]) => readListedCoinMarkets(this.#database(), coinTypes, {
    // An answer from minutes ago, which no alert may be set by.
    nowMs: this.now, trackedPoolMarket: async () => ({ [LEAF]: { circulatingSupplyAtoms: String(3n * LEAF_SUPPLY * 10n ** 9n) } }),
  });

  /** Another process takes the watch over, which knows only what was saved. */
  restart(limits: Partial<WatchLimits> = {}) {
    this.watch = createPriceAlertWatch({
      waitingCoins: () => readWaitingCoins(this.#database()),
      coinState: this.state,
      coinOf: async (coinType) => (await this.#coinsOf([coinType])).get(coinType) ?? null,
      // Every coin counts as traded, so each tick reads it. Which ones did is `readTradedCoins`'s own test.
      replica: () => ({ ...this.#database(), read: (async (sql: string, values: [string[]]) => (sql.includes("unnest")
        ? { rows: values[0].map((coin_type) => ({ coin_type })) }
        : this.#database().read(sql, values))) as unknown as ReadableDatabase["read"] }),
      market: () => ({ origin: "https://infra.test", fetch: async (input) => { await this.before(); return this.#answer(new URL(String(input))); }, now: () => this.now, timeoutMs: 1_000, statusCacheMs: 0, expected: null }),
      save: async (turn) => { await this.saving(); return this.save(turn); },
      drop: (coinType) => withTransaction(this.web, (transaction) => dropCoin(transaction.forModule("social"), coinType)),
      limits: { coinsAtOnce: 2, ...limits },
      now: () => this.now,
    });
  }

  state = (coinType: string) => readCoinState(this.#database(), coinType);
  save = (turn: CoinTurn) => withTransaction(this.web, (transaction) => saveTurn(transaction.forModule("social"), turn));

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
    const before = Number(url.searchParams.get("before")?.split(":")[0] ?? Infinity);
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
    const answer = await this.call(as, "POST", "/seen", { alerts: alerts.map(({ alert_id, set_no }) => ({ alert_id, set_no })) });
    assert.equal(answer.status, 204, JSON.stringify(answer.body));
  }

  /** How far a coin's trades were read. */
  readMs = async (coinType = LEAF) => Number((await this.admin.query("SELECT read_ms FROM social_price_alert_coins WHERE coin_type = $1", [coinType])).rows[0]?.read_ms);

  /** Many alerts of an account at once, set as the test began. */
  async fill(accountId: string, count: number, { coinType = LEAF, unit = "price_usd", level = 9, reachedMs = null as number | null, seenMs = null as number | null } = {}) {
    await this.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, quote_type, armed_ms, reached_ms, seen_ms)
      SELECT gen_random_uuid(), $1, $2, $3, 'above', $4, 1, CASE WHEN $3 = 'price_quote' THEN '${SUI_COIN_TYPE}' END, ${START}, $5, $6 FROM generate_series(1, $7::int)`, [accountId, coinType, unit, level, reachedMs, seenMs, count]);
    await this.admin.query(`INSERT INTO social_price_alert_coins (coin_type, read_ms) VALUES ($1, ${START}) ON CONFLICT DO NOTHING`, [coinType]);
  }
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
    unit: "market_cap_usd", direction: "above", level: "4800000", coin_count: "1000000000", armed_ms: START, reached_ms: null, set_no: set.set_no, trades_lost: false, quote_changed: false, seen: false,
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
  assert.equal(world.pages, 9);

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
  await world.set();
  // The crossing is on the second page, which an engine answers that has not seen it.
  world.trades.push({ at: START + 10 * SECOND, price: 0.003 }, ...Array.from({ length: 60 }, (_, index) => ({ at: START + (20 + index) * SECOND, price: 0.002 })));
  world.behind = [0, ...Array.from({ length: 4 }, () => 2 * MINUTE - 5 * SECOND)];
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual([await world.reached(), (await world.read()).alerts[0]!.trades_lost], [{ 4800000: null }, true]);
  await world.tick(world.now + MINUTE);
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
  assert.deepEqual([await world.readMs(), (await world.read()).up_to_date], [world.now, true]);
  world.trades.push({ at: world.now + SECOND, price: 0.005 });
  await world.tick(world.now + 2 * SECOND);
  const reached = (await world.read()).alerts.find(({ alert_id }) => alert_id === old.alert_id)!;
  assert.deepEqual([reached.reached_ms, reached.trades_lost], [world.now - SECOND, true]);
  assert.equal((await world.set({ level: "8000000" }, old.alert_id)).trades_lost, false, "set anew, it needs none of them");
}));

test("a long way back is read over several turns, and newer alerts go on meanwhile", { skip }, () => withWorld(async (world) => {
  // One turn a tick, so another process can take over after each.
  const limits = { pagesATurn: 3, pagesATick: 3, page: 50 };
  world.restart(limits);
  await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 }, ...Array.from({ length: 500 }, (_, index) => ({ at: START + MINUTE + index * SECOND, price: 0.002 })));
  world.now = START + HOUR;
  await world.set({ level: "4100000" });
  world.trades.push({ at: world.now + SECOND, price: 0.0021 });
  await world.tick(world.now + 2 * SECOND);
  assert.deepEqual([await world.reached(), world.pages], [{ 4800000: null, 4100000: START + HOUR + SECOND }, 3]);
  const { alerts, up_to_date } = await world.read();
  assert.deepEqual([alerts.map(({ trades_lost }) => trades_lost), up_to_date], [[false, false], false], "late, and nothing is missed");
  let ticks = 0;
  for (; (await world.reached())[4800000] === null && ticks < 12; ticks += 1) {
    world.down = ticks === 2 ? /./ : null;
    world.restart(limits);
    await world.tick(world.now + 10 * SECOND);
    assert.ok(world.pages <= 3);
  }
  const [found] = (await world.read()).alerts.filter(({ level }) => level === "4800000");
  assert.deepEqual([found!.reached_ms, found!.trades_lost], [START + SECOND, false], `${ticks} ticks`);
}));

test("a coin is told with all that waits on it, and left when nothing does", { skip }, () => withWorld(async (world) => {
  assert.equal(await world.state(LEAF), null);
  const first = await world.set({ unit: "price_usd", level: "0.5" });
  world.now += SECOND;
  const { alert_id } = await world.set({ level: "7000000" }, undefined, "nova");
  const { alerts, readMs, unread } = (await world.state(LEAF))!;
  assert.deepEqual([readMs, unread, alerts.map(({ setNo, ...alert }) => (assert.match(setNo, /^\d+$/), alert)).toSorted((left, right) => left.armedMs - right.armedMs)], [START, [], [
    { alertId: first.alert_id, unit: "price_usd", direction: "above", level: "0.5", coin_count: "1", quoteType: null, armedMs: START },
    { alertId: alert_id, unit: "market_cap_usd", direction: "above", level: "7000000", coin_count: "1000000000", quoteType: null, armedMs: START + SECOND },
  ]]);
  const [early, late] = alerts.toSorted((left, right) => left.armedMs - right.armedMs);
  assert.ok(BigInt(early!.setNo) < BigInt(late!.setNo));
  const web = autocommitReader(world.web, "social", { label: "test" });
  assert.deepEqual(await readWaitingCoins(web), [{ coinType: LEAF, readMs: START }]);
  const drop = () => withTransaction(world.web, (transaction) => dropCoin(transaction.forModule("social"), LEAF));
  await world.call("kai", "DELETE", `/${first.alert_id}`);
  await drop();
  assert.equal((await readWaitingCoins(web)).length, 1, "nova's still waits");
  await world.call("nova", "DELETE", `/${alert_id}`);
  await world.tick(START + MINUTE);
  assert.deepEqual([await readWaitingCoins(web), world.pages], [[], 0]);
}));

test("the time of a checkpoint is found by its number, also where the numbers get longer", { skip }, () => withWorld(async (world) => {
  await world.admin.query("DELETE FROM blast_infra_fixture.checkpoint_headers");
  await world.admin.query("INSERT INTO blast_infra_fixture.checkpoint_headers VALUES (8, 'a', 500), (98, 'b', 998), (99, 'c', 999), (100, 'd', 1000), (101, 'e', 1000)");
  const at = (checkpoint: number) => readCheckpointMs(autocommitReader(world.web, "social", { label: "test" }), checkpoint);
  assert.deepEqual([await at(1), await at(9), await at(99), await at(102)], [500, 998, 999, null]);
}));

test("trades whose times run backwards are not taken for read", { skip }, () => withWorld(async (world) => {
  await world.set();
  world.trades.push({ at: START + 30 * SECOND, price: 0.002 }, { at: START + 20 * SECOND, price: 0.002 }, { at: START + 40 * SECOND, price: 0.002 });
  await world.tick(START + 2 * MINUTE);
  assert.equal((await world.read()).alerts[0]!.trades_lost, true);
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

test("a turn that is saved late moves nothing back, and gives a crossing to no alert that was set again", { skip }, () => withWorld(async (world) => {
  const { alert_id } = await world.set();
  const other = await world.set({ level: "4900000" });
  const state = (await world.state(LEAF))!;
  const found = (at: CoinState, levels: readonly string[], reachedMs = START + 80 * SECOND) =>
    ({ state: at, throughMs: START + 90 * SECOND, unread: [], reached: at.alerts.filter(({ level }) => levels.includes(level)).map((alert) => ({ alert, reachedMs, tradesLost: false })) }) satisfies CoinTurn;
  // Another process read on meanwhile, and one alert was set again.
  const unread = [{ before: "7:0:0:0", fromMs: START, toMs: START + SECOND, failed: "7:0:0:0", tries: 1, askMs: START }];
  assert.deepEqual(await world.save({ ...found(state, []), throughMs: START + 2 * MINUTE, unread }), { readMs: START + 2 * MINUTE, reached: 0 });
  world.now += 3 * MINUTE;
  await world.set({ level: "4700000" }, other.alert_id);
  assert.deepEqual(await world.save(found(state, ["4800000", "4900000"])), { readMs: null, reached: 1 });
  assert.deepEqual([await world.reached(), await world.readMs()], [{ 4800000: START + 80 * SECOND, 4700000: null }, START + 2 * MINUTE]);
  assert.deepEqual((await world.state(LEAF))!.unread, unread);
  assert.deepEqual(await world.save(found(state, ["4800000"], START + SECOND)), { readMs: null, reached: 0 }, "what was reached stays");
  // Deleted and set again with the same id and values at the same time, it is another one.
  const again = (await world.state(LEAF))!;
  await world.call("kai", "DELETE", `/${other.alert_id}`);
  await world.set({ level: "4700000" }, other.alert_id);
  assert.deepEqual(await world.save({ ...found(again, ["4700000"], world.now), throughMs: world.now + MINUTE }), { readMs: world.now, reached: 0 }, "and its trades are still to be read");
  assert.equal((await world.read()).alerts.find(({ alert_id: id }) => id === alert_id)!.reached_ms, START + 80 * SECOND);
}));

test("an alert that is set while a turn is saved waits for it, and has its trades read", { skip }, () => withWorld(async (world) => {
  await world.set();
  const state = (await world.state(LEAF))!;
  world.now += MINUTE;
  let set: Promise<unknown> | undefined;
  await withTransaction(world.web, async (transaction) => {
    const social = transaction.forModule("social");
    await saveTurn(social, { state, throughMs: world.now + SECOND, unread: [], reached: [] });
    set = world.set({ level: "5000000" });
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  });
  await set;
  assert.equal(await world.readMs(), world.now, "the chain's clock was ahead");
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
  await world.set();
  world.trades.push({ at: START + 10 * SECOND, price: 0.002 });
  // It read the trades until here, and its save comes only after another process has gone on for minutes.
  world.saving = async () => {
    world.saving = async () => undefined;
    const { now, watch } = world;
    world.trades.push({ at: START + 3 * MINUTE, price: 0.003 }, { at: START + 4 * MINUTE, price: 0.002 });
    world.restart();
    await world.set({ level: "9000000" });
    await world.tick(START + 2 * MINUTE);
    await world.tick(START + 5 * MINUTE);
    world.now = now;
    world.watch = watch;
  };
  await world.tick(START + 90 * SECOND);
  assert.deepEqual([(await world.reached())[4800000], await world.readMs()], [START + 3 * MINUTE, START + 5 * MINUTE]);
}));

test("a page that fails leaves the trades before it unread, and they are asked for again", { skip }, () => withWorld(async (world) => {
  await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 }, ...Array.from({ length: 300 }, (_, index) => ({ at: START + MINUTE + index, price: 0.002 })));
  world.before = async () => { if (world.pages === 2) world.down = /./; };
  await world.tick(START + 6 * MINUTE);
  assert.equal(world.pages, 6, "ever smaller parts are asked for");
  const [alert] = (await world.read()).alerts;
  assert.deepEqual([alert!.reached_ms, alert!.trades_lost, await world.readMs()], [null, true, world.now]);
  world.before = async () => undefined;
  world.down = null;
  world.restart();
  await world.tick(world.now + MINUTE);
  const [found] = (await world.read()).alerts;
  assert.deepEqual([found!.reached_ms, found!.trades_lost], [START + SECOND, false]);
}));

test("a trade without a dollar rate reaches no level in dollars, and holds nothing up", { skip }, () => withWorld(async (world) => {
  await world.set();
  await world.set({ unit: "price_quote", level: "0.003" });
  world.trades.push({ at: START + SECOND, price: 0.003, unpriced: true });
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual([await world.reached(), await world.readMs()], [{ 4800000: null, "0.003": START + SECOND }, world.now]);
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
  const alerts = { unit: "price_quote", level: 0.003 };
  await world.fill(uuid(0xa0), PRICE_ALERT_LIMIT, alerts);
  await world.tick(START + MINUTE);
  assert.equal(world.pages, 1);
  // Nova's are on a coin whose trades do not answer, and on one that was delisted since.
  await world.fill(uuid(0xa1), PRICE_ALERT_LIMIT - 1, { ...alerts, coinType: FIXTURE_SALE_COIN_TYPE });
  await world.fill(uuid(0xa1), 1, { ...alerts, coinType: `0x${"9".repeat(64)}::gone::GONE` });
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

test("showing a crossing late does not hide the next one, also when both came in the same millisecond", { skip }, () => withWorld(async (world) => {
  // The chain's clock is ahead of the server's, so one trade is past the level of both.
  const first = await world.set({ unit: "price_quote", level: "0.003" });
  world.trades.push({ at: START + SECOND, price: 0.004 });
  const { alert_id } = first;
  await world.tick(START + 2 * SECOND);
  const [shown] = (await world.read()).alerts;
  world.now = START + SECOND;
  const again = await world.set({ unit: "price_quote", level: "0.0035" }, alert_id);
  await world.tick(START + 10 * SECOND);
  const [next] = (await world.read()).alerts;
  assert.deepEqual([next!.reached_ms, next!.set_no], [shown!.reached_ms, again.set_no]);
  assert.notEqual(next!.set_no, shown!.set_no);
  await world.see([shown!]);
  assert.equal((await world.read()).alerts[0]!.seen, false);
  await world.see([next!]);
  assert.equal((await world.read()).alerts[0]!.seen, true);
}));

test("a price in the coin's own pair waits for nothing once the coin trades in another, until it is set again", { skip }, () => withWorld(async (world) => {
  const quoted = await world.set({ unit: "price_quote", level: "0.003" });
  const dollars = await world.set({ unit: "price_usd", level: "0.006" });
  world.quote = listedType("vaultBTC");
  world.trades.push({ at: START + SECOND, price: 0.004 });
  world.restart();
  await world.tick(START + 10 * MINUTE);
  const { alerts, up_to_date } = await world.read();
  const told = (id: string) => { const { reached_ms, quote_changed } = alerts.find(({ alert_id }) => alert_id === id)!; return [reached_ms, quote_changed]; };
  assert.deepEqual([told(quoted.alert_id), told(dollars.alert_id), up_to_date], [[null, true], [START + SECOND, false], true]);
  const again = await world.set({ unit: "price_quote", level: "0.003" }, quoted.alert_id);
  assert.deepEqual([again.armed_ms, again.quote_changed], [world.now, false], "the same level is another one now");
  world.trades.push({ at: world.now + SECOND, price: 0.004 });
  await world.tick(world.now + MINUTE);
  assert.deepEqual((await world.read()).alerts.find(({ alert_id }) => alert_id === quoted.alert_id)!.reached_ms, again.armed_ms + SECOND);
}));

test("a crossing that no page showed stays however many came since, and makes room only once it was shown", { skip }, () => withWorld(async (world) => {
  const kai = uuid(0xa0);
  await world.fill(kai, 1, { level: 7, reachedMs: START + SECOND });
  // Shown long ago, some of them more than are listed, and shown a while ago.
  await world.fill(kai, PRICE_ALERT_REACHED_MAX + 5, { reachedMs: START + 2 * SECOND, seenMs: START + 3 * SECOND });
  await world.fill(kai, 5, { level: 8, reachedMs: START, seenMs: START });
  await world.fill(kai, PRICE_ALERT_LIMIT - 1, { level: 0.004 });
  world.trades.push({ at: START + 2 * MINUTE, price: 0.003 });
  await world.tick(START + 5 * MINUTE);
  const found = await world.read();
  assert.deepEqual([found.alerts.length, found.alerts.filter(({ seen }) => !seen).length], [PRICE_ALERT_LIMIT + PRICE_ALERT_REACHED_MAX, PRICE_ALERT_LIMIT]);
  const put = { coin_type: LEAF, unit: "price_usd", direction: "above", level: "6" };
  assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, put)).code, "price_alert_limit");
  await world.see(found.alerts.filter(({ seen }) => !seen));
  await world.set({ level: "9000000" });
  assert.equal((await world.admin.query("SELECT 1 FROM social_price_alerts")).rowCount, PRICE_ALERT_REACHED_MAX + 1, "the next alert clears what is not listed");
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
    } } as typeof social, uuid(0xa0), alert_id, { ...put, level }, { coinCount: "1000000000", quoteType: null }, world.now);
  });
  assert.equal((await raced("4800000")).level, "4800000", "what it had when it was asked");
  assert.equal((await world.call("nova", "DELETE", `/${alert_id}`)).status, 204);
  await world.set(put, alert_id);
  await assert.rejects(raced("4900000"), { code: "not_found" });
  assert.equal((await world.read("nova")).alerts[0]!.level, "7000000");
}));

test("two tabs cannot set one alert too many", { skip }, () => withWorld(async (world) => {
  await world.fill(uuid(0xa0), PRICE_ALERT_LIMIT - 1);
  const body = { coin_type: LEAF, unit: "price_usd", direction: "above", level: "8" };
  const answers = await Promise.all([1, 2, 3].map(() => world.call("kai", "PUT", `/${randomUUID()}`, body)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 422, 422]);
}));

test("a coin and the coins together take so many alerts, also when several accounts set one at once", { skip }, () => withWorld(async (world) => {
  const many = uuid(0xaf);
  await world.admin.query("INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at) VALUES ($1, 'did:privy:many', 'many', now(), now())", [many]);
  const put = { coin_type: LEAF, unit: "price_usd", direction: "above", level: "1" };
  const both = async (body: object) => {
    const answers = await Promise.all(PEOPLE.map(async (as) => { const id = randomUUID(); return { as, id, ...await world.call(as, "PUT", `/${id}`, body) }; }));
    return { held: answers.find(({ status }) => status === 200)!, refused: answers.filter(({ status }) => status !== 200).map(({ status, code }) => [status, code]) };
  };
  await world.fill(many, PRICE_ALERT_COIN_LIMIT - 1);
  const { held, refused } = await both(put);
  assert.deepEqual(refused, [[422, "price_alert_coin_limit"]]);
  await world.set({ level: "9" }, held.id, held.as);

  // The coins are full but for one place. Those that no alert waits on anymore take none.
  await world.admin.query("INSERT INTO social_price_alert_coins (coin_type, read_ms) SELECT '0x' || n || '::empty::COIN', 1 FROM generate_series(1, 2000) n");
  await world.admin.query(`INSERT INTO social_price_alert_coins (coin_type, read_ms) SELECT '0x' || n || '::coin::COIN', 1 FROM generate_series(3, ${PRICE_ALERT_COINS_LIMIT}) n`);
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms)
    SELECT gen_random_uuid(), $1, '0x' || n || '::coin::COIN', 'price_usd', 'above', 9, 1, 1 FROM generate_series(3, ${PRICE_ALERT_COINS_LIMIT}) n`, [many]);
  // The two are on another one each.
  const others = [listedType("vaultBTC"), FIXTURE_SALE_COIN_TYPE].map((coin_type) => ({ ...put, coin_type, unit: "price_quote" }));
  const answers = await Promise.all(others.map(async (asked, index) => { const id = randomUUID(); return { asked, id, as: PEOPLE[index]!, ...await world.call(PEOPLE[index]!, "PUT", `/${id}`, asked) }; }));
  assert.deepEqual(answers.map(({ status }) => status).toSorted(), [200, 422]);
  const [inside, outside] = answers.toSorted((left, right) => left.status - right.status);
  assert.equal(outside!.code, "price_alert_coins_limit");
  const move = (answer: typeof inside, level: string) => world.call(answer!.as, "PUT", `/${answer!.id}`, { ...answer!.asked, level });
  assert.equal((await move(inside, "2")).status, 200, "the only one on its coin can be moved");
  // Its place is free at once, though nothing watches meanwhile.
  await world.call(inside!.as, "DELETE", `/${inside!.id}`);
  assert.equal((await move(outside, "2")).status, 200);
  assert.equal((await move(inside, "2")).code, "price_alert_coins_limit", "also for a coin that is still in the list");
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
  await world.fill(uuid(0xa0), PRICE_ALERT_LIMIT - 1);
  assert.equal((await world.call("kai", "PUT", `/${randomUUID()}`, put)).code, "price_alert_limit");
  await world.set({ level: "9" }, first.alert_id);
  await world.set({}, randomUUID(), "nova");
}));
