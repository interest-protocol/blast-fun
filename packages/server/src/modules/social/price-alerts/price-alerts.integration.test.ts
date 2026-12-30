import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { PRICE_ALERT_LIMIT, PRICE_ALERT_REACHED_MAX, priceAlertSchema, priceAlertsSchema, type PriceAlert, type PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { FIXTURE_PRESALE_ID, FIXTURE_SALE_COIN_TYPE, rebuildChainRead, seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { advanceWatermark, urlAs, useFixtureClock } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { readListedCoinMarkets } from "../coin-theses/coins.ts";
import { createPriceAlertRoutes } from "./route.ts";
import { putAlert, readWaitingAlerts, saveChecks } from "./store.ts";
import { createPriceAlertWatch, PRICE_ALERT_TICK_MS } from "./watch.ts";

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
/** Whole LEAF in circulation: a price of 0.001 SUI at $2 is a $2M market cap. */
const LEAF_SUPPLY = 1_000_000_000n;
const PEOPLE = ["kai", "nova"];

/** One SUI changes hands in each, unless `atoms` says otherwise. `unpriced` when the engine had no dollar value for it. */
type Trade = Readonly<{ at: number; price: number; atoms?: number; unpriced?: true; quote?: string }>;
type Answer = Readonly<{ status: number; body: unknown; code: string | undefined }>;

class World {
  now = START;
  trades: Trade[] = [];
  /** SUI's dollar price from each time on. */
  sui: (readonly [at: number, usd: number])[] = [[START - HOUR, 2]];
  /** The paths that do not answer. */
  down: RegExp | null = null;
  /** How far blast-infra's trades are behind the dollar prices. */
  behind = 0;
  /** How long ago the newest dollar price was published. */
  rateAge = 0;
  /** The coins in circulation, unless they are not known. */
  supplyKnown = true;
  /** Whether the engine archived what came before its trades. */
  archived = false;
  /** The trade pages asked for. */
  pages = 0;
  /** Runs before each trade answer. */
  before: () => Promise<void> = async () => undefined;
  readonly admin: Pool;
  readonly web: Pool;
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
      now: () => this.now,
    });
    this.restart();
  }

  #database = () => autocommitReader(this.web, "social", { label: "test" });

  #coinsOf = (coinTypes: readonly string[]) => readListedCoinMarkets(this.#database(), coinTypes, {
    nowMs: this.now, trackedPoolMarket: async () => (this.supplyKnown ? { [LEAF]: { circulatingSupplyAtoms: String(LEAF_SUPPLY * 10n ** 9n) } } : {}),
  });

  /** Another process takes the watch over, which knows only what was saved. */
  restart() {
    this.watch = createPriceAlertWatch({
      waiting: () => readWaitingAlerts(this.#database()),
      coinsOf: this.#coinsOf,
      replica: this.#database,
      market: () => ({ origin: "https://infra.test", fetch: async (input) => { await this.before(); return this.#answer(new URL(String(input))); }, now: () => this.now, timeoutMs: 1_000, statusCacheMs: 0, expected: null }),
      save: (checks) => withTransaction(this.web, (transaction) => saveChecks(transaction.forModule("social"), checks)),
      coinsAtOnce: 2,
    });
  }

  #suiAt = (time: number) => this.sui.findLast(([at]) => at <= time)?.[1];

  /** One check of everything that waits, at a time. */
  async tick(at = this.now, held = () => true) {
    this.now = at;
    this.pages = 0;
    await this.admin.query(`UPDATE watermarks SET timestamp_ms_hi_inclusive = ${at}`);
    await this.admin.query(`UPDATE fixture_clock SET now_ms = ${at}`);
    await this.admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type = $1", [SUI_COIN_TYPE]);
    const usd = this.#suiAt(at - this.rateAge);
    if (usd !== undefined) await seedChainRead(this.admin, { prices: [{ coin_type: SUI_COIN_TYPE, usd_price: String(usd), as_of_ms: at - this.rateAge, source: "pyth" }] });
    await this.watch.tick(new AbortController().signal, held);
    await this.watch.settled();
  }

  /** `GET /v1/{coins,pools}/…/trades`: newest first, before a cursor. */
  #answer(url: URL): Response {
    this.pages += 1;
    if (this.down?.test(url.pathname)) return Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });
    const [kind, venue, id] = url.pathname.split("/").slice(2);
    const poolKey = kind === "pools" ? `${venue}:${id}` : `cetus:0x${"c".repeat(64)}`;
    const through = this.now - this.behind;
    const before = Number(url.searchParams.get("before")?.split(":")[0] ?? Infinity);
    const trades = this.trades.filter(({ at }) => at <= through)
      .map((trade, index) => [index + 1, trade] as const).filter(([checkpoint]) => checkpoint < before).reverse()
      .slice(0, Number(url.searchParams.get("limit")))
      .map(([checkpoint, { at, price, atoms = 1e9, unpriced, quote = SUI_COIN_TYPE }]) => ({
        cursor: `${checkpoint}:0:0:0`, checkpoint, timestamp_ms: at, digest: "1".repeat(44), pool_key: poolKey, venue: poolKey.split(":")[0],
        trader: null, side: "buy", kind: "swap", quote, quote_amount: String(atoms), meme_amount: "1", price: String(price), market_cap: null, inputs: null, usd: null,
        volume_usd: unpriced ? null : this.#suiAt(at) === undefined ? null : exactText({ n: BigInt(this.#suiAt(at)! * 10) * BigInt(atoms), scale: 10 }), labels: [],
        venue_swap: { amount_in: "1", amount_out: "1", ref_amount: poolKey.startsWith("cetus") ? "0" : null, before_sqrt_price: "1", after_sqrt_price: "1", a_to_b: true },
      }));
    return Response.json({
      trades, ...(this.archived && trades.length === 0 ? { archived_before: "1:0:0:0" } : {}), provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 70_000, timestamp_ms: through, observed_ms: this.now, lag_ms: this.behind },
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
    alert_id: set.alert_id, coin: { coin_type: LEAF, presale_id: null, symbol: "LEAF", name: "Leaf", icon_url: "https://pictures.test/leaf.png" },
    unit: "market_cap_usd", direction: "above", level: "4800000", armed_ms: START, reached_ms: null, seen: false,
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
  assert.equal((await world.reached())[4800000], null, "that check did not know of it");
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
  await world.tick(START + 30 * MINUTE);
  world.sui.push([START + 40 * MINUTE, 2.5]);
  await world.tick(START + 40 * MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: START + 40 * MINUTE, "0.0024": null });
}));

test("a dollar rate is judged only once the trades have caught up with it", { skip }, () => withWorld(async (world) => {
  // $5M would be reached at the old price. The coin fell first, in a trade the engine does not serve yet.
  await world.set({ level: "4800000" });
  world.trades.push({ at: START + 58 * SECOND, price: 0.001 });
  world.sui.push([START + MINUTE, 2.5]);
  world.behind = 10 * SECOND;
  await world.tick(START + MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: null });
  await world.tick(START + MINUTE + PRICE_ALERT_TICK_MS);
  world.behind = 0;
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: null });

  // An engine that stays behind delays a crossing, and loses none.
  world.behind = 2 * PRICE_ALERT_TICK_MS;
  const [up, down] = [START + 3 * MINUTE, START + 3 * MINUTE + PRICE_ALERT_TICK_MS];
  world.sui.push([up, 5], [down, 2]);
  for (const at of [up, down, up + world.behind]) await world.tick(at);
  assert.deepEqual(await world.reached(), { 4800000: up });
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

test("a new dollar rate does not reach a level in the quote coin", { skip }, () => withWorld(async (world) => {
  // The last trade, from before the alert, is past the level already.
  await world.set({ unit: "price_quote", level: "0.0015" });
  world.sui.push([START + 30 * SECOND, 3]);
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual(await world.reached(), { "0.0015": null });
  world.trades.push({ at: START + 3 * MINUTE, price: 0.002 });
  await world.tick(START + 4 * MINUTE);
  assert.deepEqual(await world.reached(), { "0.0015": START + 3 * MINUTE });
}));

test("a dollar rate counts from the time it was published", { skip }, () => withWorld(async (world) => {
  await world.set();
  world.rateAge = 20 * SECOND;
  world.sui.push([START + 40 * SECOND, 3]);
  await world.tick(START + MINUTE);
  assert.deepEqual(await world.reached(), { 4800000: START + 40 * SECOND });
}));

test("a dollar rate that arrives late still reaches the level it reached", { skip }, () => withWorld(async (world) => {
  await world.set();
  world.rateAge = 30 * SECOND;
  // SUI rose while the coin was at $4M. By the time that is known the coin has fallen, and the check went past it.
  world.trades.push({ at: START + 45 * SECOND, price: 0.002 }, { at: START + 55 * SECOND, price: 0.0005 });
  world.sui.push([START + 50 * SECOND, 3]);
  await world.tick(START + 70 * SECOND);
  assert.deepEqual(await world.reached(), { 4800000: null });
  await world.tick(START + 80 * SECOND);
  assert.deepEqual(await world.reached(), { 4800000: START + 50 * SECOND });
}));

test("a market cap level waits for the coins in circulation", { skip }, () => withWorld(async (world) => {
  await world.set();
  const price = await world.set({ unit: "price_usd", level: "9" });
  world.trades.push({ at: START + 30 * SECOND, price: 0.003 }, { at: START + 31 * SECOND, price: 0.002 });
  world.supplyKnown = false;
  await world.tick(START + 70 * SECOND);
  assert.equal(await world.checkedMs(price.alert_id), world.now, "the other goes on");
  world.supplyKnown = true;
  await world.tick(START + 80 * SECOND);
  assert.equal((await world.reached())[4800000], START + 30 * SECOND);
}));

test("a trade paid in another coin than the chart's is not on the chart", { skip }, () => withWorld(async (world) => {
  await world.set({ unit: "price_quote", level: "0.0025" });
  await world.set();
  world.trades.push({ at: START + 30 * SECOND, price: 0.003, quote: USDC_COIN_TYPE });
  await world.tick(START + 70 * SECOND);
  assert.deepEqual(await world.reached(), { "0.0025": null, 4800000: null });
}));

test("a check that cannot see far enough back does not move on", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  const trades = world.trades;
  world.trades = [];
  world.archived = true;
  await world.tick(START + 2 * MINUTE);
  assert.equal(await world.checkedMs(set.alert_id), START);
  world.archived = false;
  world.trades = trades;
  await world.tick();
  assert.equal(await world.checkedMs(set.alert_id), world.now);
}));

test("a check of trades whose times run backwards does not move on", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  // Which was the last one before a dollar rate is not known.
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

test("a check that outlived its lease saves nothing", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 });
  await world.tick(START + 2 * MINUTE, () => false);
  assert.deepEqual([(await world.read()).alerts, await world.checkedMs(set.alert_id)], [[set], START]);
  await world.tick();
  assert.deepEqual(await world.reached(), { 4800000: START + SECOND });
}));

test("a failed page saves nothing, and the next check goes over the same time again", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  world.trades.push({ at: START + SECOND, price: 0.003 }, ...Array.from({ length: 300 }, (_, index) => ({ at: START + MINUTE + index, price: 0.002 })));
  world.before = async () => { if (world.pages === 2) world.down = /./; };
  await world.tick(START + 6 * MINUTE);
  assert.equal(world.pages, 3);
  assert.deepEqual([await world.read(), await world.checkedMs(set.alert_id)], [{ alerts: [set], up_to_date: false }, START]);
  world.before = async () => undefined;
  world.down = null;
  world.restart();
  await world.tick();
  assert.deepEqual(await world.reached(), { 4800000: START + SECOND });
}));

test("a price waits for its first dollar rate, and a trade the engine had no dollar value for holds nothing up", { skip }, () => withWorld(async (world) => {
  const set = await world.set();
  const quote = await world.set({ unit: "price_quote", level: "9" });
  world.sui = [];
  world.trades.push({ at: START + SECOND, price: 0.0024, unpriced: true });
  await world.tick(START + 2 * MINUTE);
  assert.deepEqual([await world.checkedMs(set.alert_id), await world.checkedMs(quote.alert_id)], [START, world.now]);
  world.sui = [[world.now + SECOND, 1]];
  await world.tick(world.now + MINUTE);
  assert.deepEqual([(await world.reached())[4800000], await world.checkedMs(set.alert_id)], [null, world.now]);
  world.sui.push([world.now + SECOND, 2]);
  await world.tick(world.now + MINUTE);
  assert.equal((await world.reached())[4800000], world.now, "the first rate after it that reaches the level");
}));

test("a sale's coin is read from its own pool", { skip }, () => withWorld(async (world) => {
  // Whole coins of the sale have other decimals than SUI: this many atoms are past every level here.
  const HIGH = 1e6;
  const set = await world.set({ coin_type: FIXTURE_SALE_COIN_TYPE, unit: "price_quote", level: "1" });
  assert.equal(set.coin.presale_id, FIXTURE_PRESALE_ID);
  world.trades.push({ at: START + 10 * SECOND, price: HIGH }, { at: START + 11 * SECOND, price: 0.000001 });
  await world.tick(START + MINUTE);
  assert.deepEqual(await world.reached(), { 1: START + 10 * SECOND });
}));

test("one read per coin serves every alert on it, and one coin that fails holds up no other", { skip }, () => withWorld(async (world) => {
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, armed_ms, checked_ms)
    SELECT gen_random_uuid(), account_id, $1, 'price_quote', 'above', 0.003, ${START}, ${START} FROM social_accounts, generate_series(1, ${PRICE_ALERT_LIMIT})`, [LEAF]);
  await world.tick(START + MINUTE);
  assert.equal(world.pages, 1);
  // Nova's are on a coin whose trades do not answer, and on one that was delisted since.
  await world.admin.query("UPDATE social_price_alerts SET coin_type = $1 WHERE account_id = $2", [FIXTURE_SALE_COIN_TYPE, uuid(0xa1)]);
  await world.admin.query("UPDATE social_price_alerts SET coin_type = $1 WHERE account_id = $2 AND alert_id = (SELECT min(alert_id::text)::uuid FROM social_price_alerts WHERE account_id = $2)", [`0x${"9".repeat(64)}::gone::GONE`, uuid(0xa1)]);
  world.down = /\/pools\//;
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
  await Promise.all([one, world.watch].map(async (watch) => { await watch.tick(new AbortController().signal, () => true); await watch.settled(); }));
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
  const fill = (count: number, reached: string) => world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, armed_ms, checked_ms, reached_ms)
    SELECT gen_random_uuid(), $1, $2, 'market_cap_usd', 'above', 4800000, ${START}, ${START}, ${reached} FROM generate_series(1, ${count})`, [uuid(0xa0), LEAF]);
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
    } } as typeof social, uuid(0xa0), alert_id, { ...put, level }, world.now);
  });
  assert.equal((await raced("4800000")).level, "4800000", "what it had when it was asked");
  assert.equal((await world.call("nova", "DELETE", `/${alert_id}`)).status, 204);
  await world.set(put, alert_id);
  await assert.rejects(raced("4900000"), { code: "not_found" });
  assert.equal((await world.read("nova")).alerts[0]!.level, "7000000");
}));

test("two tabs cannot set one alert too many", { skip }, () => withWorld(async (world) => {
  await world.admin.query(`INSERT INTO social_price_alerts (alert_id, account_id, coin_type, unit, direction, level, armed_ms, checked_ms)
    SELECT gen_random_uuid(), $1, $2, 'price_usd', 'above', 9, ${START}, ${START} FROM generate_series(2, ${PRICE_ALERT_LIMIT})`, [uuid(0xa0), LEAF]);
  const body = { coin_type: LEAF, unit: "price_usd", direction: "above", level: "8" };
  const answers = await Promise.all([1, 2, 3].map(() => world.call("kai", "PUT", `/${randomUUID()}`, body)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 422, 422]);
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
