import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import type { CheckedAlert, StoredAlert } from "./store.ts";
import { createPriceAlertWatch } from "./watch.ts";

/**
 * The watch against a slow, simple reference. On histories made at random, with prices, rates and coins in circulation that
 * come late, are missing or come out of order, each check must find exactly what going over everything known by then finds.
 */

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const OTHER = `0x${"2".repeat(64)}::other::OTHER`;
const COINS = ["a", "b"].map((letter) => `0x${letter.repeat(64)}::coin::COIN`);
/** Coins in circulation, and no decimals anywhere, so the reference counts in small whole numbers. */
const SUPPLY = 10;
/** A few seconds of them. After a change to the watch, run some thousands once. */
const HISTORIES = 60;

type Trade = Readonly<{ at: number; price: number; own: number | null; atoms: number; quote: string }>;
type Rate = Readonly<{ asOf: number; landed: number; usd: number }>;
type Seen = Readonly<{ asOf: number; seenAt: number; usd: number }>;
type Fault = "none" | "unavailable" | "later page" | "archived" | "backwards" | "save" | "lease";

const pick = <T>(random: () => number, ...of: readonly T[]): T => of[Math.floor(random() * of.length)]!;

/** A small seeded generator, so a failure can be run again. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const reaches = ({ direction, level }: PriceAlertPut, value: number) => (direction === "above" ? value >= Number(level) : value <= Number(level));

/** Every dollar value a coin was at: of each trade by its own and by the rates of its time, and of the last trade at each new rate. */
function dollarValues(trades: readonly Trade[], rates: readonly Seen[], by: number): (readonly [at: number, value: number])[] {
  const own = trades.flatMap((trade) => (trade.own === null ? [] : [[trade.at, trade.price * trade.own * by] as const]));
  const during = trades.flatMap(({ at, price }) => rates.filter(({ asOf, seenAt }) => asOf < at && at <= seenAt).map(({ usd }) => [at, price * usd * by] as const));
  const resting = rates.flatMap(({ asOf, usd }) => trades.filter(({ at }) => at <= asOf).slice(-1).map(({ price }) => [asOf, price * usd * by] as const));
  return [...own, ...during, ...resting];
}

/** Everything a level was at up to a time, from all that is known, whatever was checked before. The first time it was reached, or null. */
function firstReached(alert: StoredAlert, tape: readonly Trade[], rates: readonly Seen[], through: number): number | null {
  const trades = tape.filter(({ quote }) => quote === QUOTE);
  const values = alert.unit === "price_quote" ? trades.map(({ at, price }) => [at, price] as const) : dollarValues(trades, rates, alert.unit === "market_cap_usd" ? SUPPLY : 1);
  const times = values.filter(([at, value]) => at >= alert.armedMs && at <= through && reaches(alert, value)).map(([at]) => at);
  return times.length ? Math.min(...times) : null;
}

class History {
  now = 1_000_000;
  readonly random: () => number;
  readonly tapes = new Map<string, Trade[]>(COINS.map((coin) => [coin, []]));
  readonly rates: Rate[] = [];
  alerts: StoredAlert[] = [];
  /** What this process saw of the rates. */
  seen: Seen[] = [];
  replicaAt = 0;
  ratesAnswer = true;
  supplyKnown = true;
  faults = new Map<string, Fault>();
  served = new Map<string, number>();
  pages = new Map<string, number>();
  /** What the owner does while a coin is read. */
  meanwhile: (() => void) | null = null;
  watch = this.start();
  found = 0;

  constructor(seed: number) {
    this.random = seeded(seed);
  }

  start() {
    return createPriceAlertWatch({
      waiting: async () => this.alerts.filter(({ reachedMs }) => reachedMs === null),
      coinsOf: async (types) => new Map(types.map((coin_type) => [coin_type, {
        card: { coin_type, presale_id: null, decimals: 0 }, circulating: this.supplyKnown ? String(SUPPLY) : null, venue: "cetus", poolId: null, quote: { coinType: QUOTE, decimals: 0 },
      } as ListedCoinMarket])),
      replica: () => ({ read: async () => { const rate = this.rate(); return { rows: rate ? [{ coin_type: QUOTE, as_of_ms: String(rate.asOf), seen_ms: String(rate.seenAt), usd: String(rate.usd) }] : [] }; } }) as unknown as ReadableDatabase,
      market: () => ({ origin: "https://infra.test", fetch: async (input) => this.answer(new URL(String(input))), now: () => this.now, timeoutMs: 1_000, statusCacheMs: 0, expected: null }),
      save: async (checks) => this.save(checks),
      coinsAtOnce: 2,
    });
  }

  /** The newest rate the replica has. */
  rate(): Seen | null {
    if (!this.ratesAnswer) return null;
    const rate = this.rates.findLast(({ landed }) => landed <= this.replicaAt);
    return rate ? { asOf: rate.asOf, seenAt: this.replicaAt, usd: rate.usd } : null;
  }

  tapeOf = (coin: string) => this.tapes.get(coin)!.filter(({ at }) => at <= this.served.get(coin)!);

  answer(url: URL): Response {
    const coin = COINS.find((type) => decodeURIComponent(url.pathname).includes(type))!;
    const fault = this.faults.get(coin);
    const page = (this.pages.get(coin) ?? 0) + 1;
    this.pages.set(coin, page);
    this.meanwhile?.();
    if (fault === "unavailable" || (fault === "later page" && page > 1)) return Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });
    const through = this.served.get(coin)!;
    const before = Number(url.searchParams.get("before")?.split(":")[0] ?? Infinity);
    let trades = this.tapeOf(coin).map((trade, index) => ({ ...trade, checkpoint: index + 1 }));
    if (fault === "archived") trades = trades.slice(-3);
    if (fault === "backwards" && trades.length > 2) {
      const [left, right] = [trades.at(-2)!, trades.at(-1)!];
      trades.splice(-2, 2, { ...left, at: right.at }, { ...right, at: left.at });
    }
    const some = trades.filter(({ checkpoint }) => checkpoint < before).reverse().slice(0, Number(url.searchParams.get("limit")));
    const oldest = some.at(-1)?.checkpoint ?? 0;
    return Response.json({
      ...(fault === "archived" && oldest <= (trades[0]?.checkpoint ?? 0) ? { archived_before: `${trades[0]?.checkpoint ?? 1}:0:0:0` } : {}),
      trades: some.map(({ checkpoint, at, price, own, atoms, quote }) => ({
        cursor: `${checkpoint}:0:0:0`, checkpoint, timestamp_ms: at, digest: "1".repeat(44), pool_key: `bluefin:0x${"c".repeat(64)}`, venue: "bluefin", trader: null, side: "buy", kind: "swap",
        quote, quote_amount: String(atoms), meme_amount: "1", price: String(price), market_cap: null, inputs: null, usd: null, volume_usd: own === null ? null : String(own * atoms), labels: [],
        venue_swap: { amount_in: "1", amount_out: "1", ref_amount: null, before_sqrt_price: "1", after_sqrt_price: "1", a_to_b: true },
      })),
      provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 70_000, timestamp_ms: through, observed_ms: through, lag_ms: 0 },
    });
  }

  /** As the store does it. */
  save(checks: readonly CheckedAlert[]): void {
    if (checks.some(({ alert }) => this.faults.get(alert.coin_type) === "save")) throw new Error("not saved");
    this.alerts = this.alerts.map((held) => {
      const check = checks.find(({ alert }) => (["alertId", "armedMs", "unit", "direction", "level"] as const).every((column) => alert[column] === held[column]));
      return check && held.reachedMs === null ? { ...held, checkedMs: Math.max(held.checkedMs, check.checkedMs), reachedMs: check.reachedMs } : held;
    });
  }

  /** Sets an alert, or moves one. */
  arm(alertId = `alert-${this.alerts.length}`, coin_type = pick(this.random, ...COINS)): void {
    const unit = pick(this.random, "price_quote" as const, "price_usd" as const, "market_cap_usd" as const);
    const direction = pick(this.random, "above" as const, "below" as const);
    const value = pick(this.random, 1, 2, 3, 4, 6, 8, 9, 12, 16) * (unit === "market_cap_usd" ? SUPPLY : 1);
    const next: StoredAlert = { alertId, coin_type, unit, direction, level: String(value), armedMs: this.now, checkedMs: this.now, reachedMs: null, seen: false };
    this.alerts = [...this.alerts.filter((alert) => alert.alertId !== alertId), next];
  }

  /** Time goes by: the coins trade and the quote's price moves. */
  pass(): void {
    const { random } = this;
    const from = this.now;
    this.now += pick(random, 1_000, 5_000, 5_000, 20_000, 70_000);
    const within = () => from + 1 + Math.floor(random() * (this.now - from) / 100) * 100;
    let last = this.rates.at(-1);
    for (const asOf of Array.from({ length: pick(random, 0, 1, 1, 3) }, within).sort((left, right) => left - right)) {
      if (last && asOf <= last.asOf) continue;
      last = { asOf, landed: Math.max(last?.landed ?? 0, asOf + pick(random, 0, 500, 5_000, 40_000)), usd: pick(random, 0.5, 1, 1, 2, 3) };
      this.rates.push(last);
    }
    for (const tape of this.tapes.values()) {
      const times = Array.from({ length: pick(random, 0, 0, 1, 2, 5, 5, random() < 0.1 ? 300 : 3) }, within).sort((left, right) => left - right);
      for (const at of times) {
        const own = random() < 0.2 ? null : this.rates.findLast(({ landed }) => landed <= at)?.usd ?? null;
        tape.push({ at, price: pick(random, 1, 2, 2, 3, 4), own, atoms: pick(random, 1, 1_000), quote: random() < 0.1 ? OTHER : QUOTE });
      }
    }
  }

  /** What answers at this tick, and how far. */
  weather(): boolean {
    const { random } = this;
    this.replicaAt = Math.max(this.replicaAt, this.now - pick(random, 0, 0, 300, 8_000));
    this.ratesAnswer = random() > 0.1;
    this.supplyKnown = random() > 0.15;
    const held = random() > 0.05;
    this.pages.clear();
    for (const coin of COINS) {
      this.served.set(coin, this.now - pick(random, 0, 0, 200, 3_000, 30_000));
      this.faults.set(coin, held ? pick(random, ...Array<Fault>(12).fill("none"), "unavailable", "later page", "archived", "backwards", "save") : "lease");
    }
    this.meanwhile = random() < 0.2 ? () => { this.meanwhile = null; this.arm(random() < 0.5 && this.alerts.length ? pick(random, ...this.alerts).alertId : undefined); } : null;
    return held;
  }

  async tick(label: string): Promise<void> {
    const held = this.weather();
    const before = this.alerts.filter(({ reachedMs }) => reachedMs === null);
    const rate = this.rate();
    // The watch asks for no rates while nothing waits, and forgets those it had.
    if (before.length === 0) this.seen = [];
    else if (rate) this.seen.push(rate);

    await this.watch.tick(new AbortController().signal, () => held);
    await this.watch.settled();

    for (const alert of before) this.compare(alert, label);
  }

  compare(alert: StoredAlert, label: string): void {
    const after = this.alerts.find((other) => (["alertId", "coin_type", "armedMs", "unit", "direction", "level"] as const).every((column) => other[column] === alert[column]));
    // It was moved while its coin was read.
    if (!after) return;
    const judged = alert.unit === "price_quote" || (this.seen.length > 0 && (alert.unit === "price_usd" || this.supplyKnown));
    const expected = judged ? firstReached(alert, this.tapeOf(alert.coin_type), this.seen, this.served.get(alert.coin_type)!) : null;
    const fault = this.faults.get(alert.coin_type)!;
    // A check that failed finds nothing, unless what failed was not needed.
    if (fault === "none" || after.reachedMs !== null) assert.equal(after.reachedMs, expected, `${label}: ${JSON.stringify({ fault, alert, now: this.now })}`);
    if (after.reachedMs !== null) this.found += 1;
  }

  restart(): void {
    this.watch = this.start();
    this.seen = [];
  }
}

test("on histories made at random, the watch finds what a look at everything known finds", async () => {
  let found = 0;
  for (let seed = 1; seed <= HISTORIES; seed += 1) {
    const history = new History(seed);
    history.pass();
    for (let step = 1; step <= 25; step += 1) {
      if (history.random() < 0.6) history.arm();
      if (history.random() < 0.1 && history.alerts.length) history.arm(pick(history.random, ...history.alerts).alertId);
      if (history.random() < 0.05) history.restart();
      history.pass();
      await history.tick(`seed ${seed}, step ${step}`);
    }
    found += history.found;
  }
  assert.ok(found > 4 * HISTORIES, `${found} crossings`);
});

test("coins that are slow to look up or to read hold up no other", { timeout: 20_000 }, async () => {
  const coins = Array.from({ length: 120 }, (_, index) => `0x${String(index + 1).padStart(64, "0")}::coin::COIN`);
  const alerts = coins.map((coin_type, index): StoredAlert => ({ alertId: String(index), coin_type, unit: "price_quote", direction: "above", level: "1", armedMs: 0, checkedMs: 0, reachedMs: null, seen: false }));
  const never = new Promise<never>(() => {});
  const saved = new Set<string>();
  const slow = { lookup: true };
  const watch = createPriceAlertWatch({
    waiting: async () => alerts.filter(({ alertId }) => !saved.has(alertId)),
    // The first of the lookups does not answer.
    coinsOf: async (types) => (types.includes(coins[0]!) && slow.lookup ? never : new Map(types.map((coin_type) => [coin_type, {
      card: { coin_type, presale_id: null, decimals: 0 }, circulating: "1", venue: "cetus", poolId: null, quote: { coinType: QUOTE, decimals: 0 },
    } as ListedCoinMarket]))),
    replica: () => ({ read: async () => ({ rows: [] }) }) as unknown as ReadableDatabase,
    market: () => ({
      origin: "https://infra.test", now: () => 100_000, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
      // Nor does one coin's read.
      fetch: async (input) => (decodeURIComponent(String(input)).includes(coins[119]!) ? never : Response.json({
        trades: [], provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1, timestamp_ms: 100_000, observed_ms: 100_000, lag_ms: 0 },
      })),
    }),
    save: async (checks) => { for (const { alert } of checks) saved.add(alert.alertId); },
    coinsAtOnce: 4,
  });
  const { signal } = new AbortController();
  const tick = async () => { const outcome = await watch.tick(signal, () => true); await new Promise((resolve) => { setTimeout(resolve, 300); }); return outcome; };
  await tick();
  assert.ok(coins.slice(50, 119).every((_, index) => saved.has(String(index + 50))), `${saved.size} coins`);
  saved.delete("60");
  const { checking } = await tick();
  assert.equal(checking, 52, "what still waits is not started again");
  assert.ok(saved.has("60"));
});
