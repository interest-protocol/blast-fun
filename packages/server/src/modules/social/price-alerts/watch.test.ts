import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import type { CheckedAlert, Saved, StoredAlert } from "./store.ts";
import { createPriceAlertWatch, PRICE_ALERT_LIMITS, type WatchLimits } from "./watch.ts";

/**
 * The watch against the chain itself. Two processes share one store and take over from each other at random, engines are at
 * different points and change between pages, answers and saves come steps late or never, and owners move, delete and set
 * alerts meanwhile. Old trades are archived, pages are served twice, one trade cannot be read at all, and more trades come than a turn
 * may read. Whatever happened, an alert may only ever say what the whole chain says: its first trade past the level. And
 * once things work again, each says so within a set number of ticks.
 *
 * What is expected comes from a list of trades in small whole numbers, compared as whole numbers. Nothing of the watch, of
 * how it counts time, or of its prices is used for it.
 */

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const COINS = ["a", "b", "c"].map((letter) => `0x${letter.repeat(64)}::coin::COIN`);
/** Histories the suite runs, and steps in each. */
const HISTORIES = 100;
/** Others that once showed something the first ones do not: alerts that came to a stand behind the trade that cannot be read. */
const FOUND = [1047, 3023];
const STEPS = 40;
/**
 * Ticks within which every alert is right once things work again. Most of them go to closing in on the trade that cannot be
 * read: each turn halves the time that it may be in.
 */
const TICKS_TO_CATCH_UP = 120;

/** One trade: `price` thousandths of a quote atom per coin atom, at a rate of `cents` per whole quote coin, or none, or a senseless one of zero. */
type Trade = Readonly<{ checkpoint: number; at: number; price: number; cents: number | null }>;

/**
 * Coins have 6 decimals and quotes 9. So a price of 1 is 0.000001 quote coins, at 1 cent it is $0.00000001, and every 1,000
 * coins there are when an alert is set are worth $0.00001. Each unit counts in those.
 */
const UNITS = {
  price_quote: { places: 6, of: ({ price }: Trade) => price },
  price_usd: { places: 8, of: ({ price, cents }: Trade) => (cents ? price * cents : null) },
  market_cap_usd: { places: 5, of: ({ price, cents }: Trade, thousands: number) => (cents ? price * cents * thousands : null) },
} as const;

const written = (count: number, places: number) => `${Math.floor(count / 10 ** places)}.${String(count % 10 ** places).padStart(places, "0")}`;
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

/** A trade as blast-infra serves it. */
const tradeRow = (checkpoint: number, at: number, price: string, worth: Readonly<Record<"usd" | "volume_usd", unknown>>) => ({
  cursor: `${checkpoint}:0:0:0`, checkpoint, timestamp_ms: at, digest: "1".repeat(44), pool_key: `bluefin:0x${"c".repeat(64)}`, venue: "bluefin", trader: null, side: "buy", kind: "swap",
  quote: QUOTE, quote_amount: "7", meme_amount: "1", price, market_cap: null, inputs: null, labels: [], ...worth,
  venue_swap: { amount_in: "1", amount_out: "1", ref_amount: null, before_sqrt_price: "1", after_sqrt_price: "1", a_to_b: true },
});

/** An alert as stored, with its level as a whole number too, and the thousands of coins there were when it was set. */
type Row = StoredAlert & Readonly<{ count: number; thousands: number }>;

type Tape = readonly Trade[];
type Engine = Readonly<{ applied: number; at: number; now: number; cut: number; bad?: number }>;

/** What blast-infra answers to a trades request, or null when it cannot because of the `bad` trade. */
function pageOf(tape: Tape, asked: URLSearchParams, { applied, at, now, cut, bad }: Engine): Response {
  const [before, limit] = [Number(asked.get("before")?.split(":")[0] ?? Infinity), Number(asked.get("limit"))];
  // It is still deleting what it archived: every other trade is gone.
  const some = tape.filter(({ checkpoint }) => checkpoint <= applied && checkpoint < before && (checkpoint >= cut || (checkpoint % 2 && checkpoint !== bad))).slice(-limit).reverse();
  if (some.some(({ checkpoint }) => checkpoint === bad)) return down();
  return Response.json({
    ...(cut > 1 && (some.length < limit || some.at(-1)!.checkpoint < cut) ? { archived_before: `${cut}:0:0:0` } : {}),
    trades: some.map(({ checkpoint, at: tradedMs, price, cents }) => tradeRow(checkpoint, tradedMs, written(price, 3), cents === null
      ? { usd: null, volume_usd: checkpoint % 2 ? null : "1" }
      : { usd: { price: String(cents), expo: -2, publish_time: 1, age_ms: 0 }, volume_usd: cents ? written(7 * cents, 11) : "0" })),
    provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: applied, timestamp_ms: at, observed_ms: now, lag_ms: 0 },
  });
}
const down = () => Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });

/** What the replica answers when asked for the first checkpoint from a number or a time on. */
function marksOf(times: readonly number[], sql: string, least: number) {
  const checkpoint = sql.includes("WHERE checkpoint") ? least : times.findIndex((at, index) => index > 0 && at >= least);
  return { rows: checkpoint > 0 && checkpoint < times.length ? [{ checkpoint: String(checkpoint), timestamp_ms: String(times[checkpoint]) }] : [] };
}

const coinRow = (coin_type: string) =>
  ({ card: { coin_type, presale_id: null, decimals: 6 }, launched: true, circulating: null, venue: "cetus", poolId: null, quote: { coinType: QUOTE, symbol: "Q", decimals: 9 } }) as ListedCoinMarket;

/** The store's answers about rows, as its own statements give them. */
const waitingIn = (rows: () => readonly StoredAlert[]) => {
  const waiting = (coin?: string) => rows().filter(({ reachedMs, coin_type }) => reachedMs === null && (coin === undefined || coin === coin_type));
  const oldest = (alerts: readonly StoredAlert[]) => Math.min(...alerts.map(({ checkedMs }) => checkedMs));
  return {
    waitingCoins: async () => [...Map.groupBy(waiting(), ({ coin_type }) => coin_type)].map(([coinType, alerts]) => ({ coinType, oldestMs: oldest(alerts) })),
    waitingAlerts: async (coin: string, after: string | null, limit: number) =>
      waiting(coin).filter(({ alertId }) => after === null || alertId > after).toSorted((left, right) => (left.alertId < right.alertId ? -1 : 1)).slice(0, limit),
    oldestSince: async (coin: string, sinceMs: number) => {
      const from = waiting(coin).filter(({ checkedMs }) => checkedMs >= sinceMs);
      return from.length ? oldest(from) : null;
    },
  };
};

class History {
  readonly random: () => number;
  now = 1_000_000;
  checkpoint = 1;
  readonly tapes = new Map<string, Trade[]>(COINS.map((coin) => [coin, []]));
  /** The time of each checkpoint, by its number. */
  readonly times = [0, 1_000_000];
  rows: Row[] = [];
  /** The first checkpoint whose trades are not archived. */
  cut = 1;
  /** A trade that no engine can ever serve, and its coin. */
  bad: Readonly<{ coin: string; checkpoint: number }> | null = null;
  /** Turned off at the end, when everything works again. */
  troubled = true;
  /** Answers and saves that are on their way. */
  late: (() => void)[] = [];
  watches: ReturnType<typeof createPriceAlertWatch>[];
  /** Saves that found an alert no longer where its check began. */
  refused = 0;

  constructor(seed: number) {
    this.random = seeded(seed);
    this.watches = [this.start(), this.start()];
  }

  chance = (part: number) => this.troubled && this.random() < part;

  /** Lets something through now or some steps later. */
  arrive = async () => { if (this.chance(0.2)) await new Promise<void>((resolve) => { this.late.push(resolve); }); };

  start() {
    return createPriceAlertWatch({
      ...waitingIn(() => this.rows),
      coinOf: async (coin) => {
        await this.arrive();
        if (this.chance(0.05)) throw new Error("no lookup");
        return coinRow(coin);
      },
      replica: () => ({ read: async (sql: string, [coins, since]: [string[], number[]]) => {
        if (this.chance(0.2)) throw new Error("no replica");
        if (sql.includes("checkpoint_headers")) return marksOf(this.times, sql, Number(coins));
        const seen = this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 3) : 0);
        return { rows: coins.filter((coin, index) => this.tapes.get(coin)!.some(({ checkpoint, at }) => checkpoint <= seen && at >= since[index]!)).map((coin_type) => ({ coin_type })) };
      } }) as unknown as ReadableDatabase,
      market: () => ({ origin: "https://infra.test", fetch: async (input) => { const answer = this.answer(new URL(String(input))); await this.arrive(); return answer; }, now: () => this.now, timeoutMs: 60_000, statusCacheMs: 0, expected: null }),
      save: async (checks) => { await this.arrive(); if (this.chance(0.05)) throw new Error("not saved"); const saved = this.save(checks); await this.arrive(); return saved; },
      limits: { coinsAtOnce: 2, pagesATick: 11, pagesATurn: 5, firstPage: 2, page: 4, alerts: 3, alertPagesATurn: 2 },
    });
  }

  /** A page from an engine that is some checkpoints behind, in whatever state it is. */
  answer(url: URL): Response {
    if (this.chance(0.07)) return down();
    const applied = Math.max(1, this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 1, 2, 6, 60) : 0));
    const coin = COINS.find((type) => decodeURIComponent(url.pathname).includes(type))!;
    // Now and then it serves the newest page again.
    if (this.chance(0.03)) url.searchParams.delete("before");
    return pageOf(this.tapes.get(coin)!, url.searchParams, { applied, at: this.times[applied]!, now: this.now, cut: this.cut, bad: this.bad?.coin === coin ? this.bad.checkpoint : undefined });
  }

  /** What the store's statement does (`saveChecks`, whose own tests run it). */
  save(checks: readonly CheckedAlert[]): Saved {
    const count = { saved: 0, reached: 0 };
    for (const { alert, checkedMs, reachedMs, tradesLost } of checks) {
      const index = this.rows.findIndex((row) => row.reachedMs === null && (["alertId", "coin_type", "unit", "direction", "level", "coin_count", "armedMs", "checkedMs"] as const).every((column) => row[column] === alert[column]));
      if (index < 0) { this.refused += 1; continue; }
      const row = this.rows[index]!;
      assert.ok(!tradesLost || (this.cut > 1 && row.checkedMs <= this.times[this.cut - 1]!), "it says that trades are gone, and none is");
      this.rows[index] = { ...row, checkedMs, reachedMs, tradesLost: row.tradesLost || tradesLost };
      count.saved += 1;
      if (reachedMs !== null) count.reached += 1;
    }
    return count;
  }

  /** An owner sets an alert, moves one, deletes one, or deletes one and sets it again with the same id, on any coin, also within the same millisecond. */
  owner(): void {
    const { random } = this;
    const old = this.rows.length && random() < 0.4 ? pick(random, ...this.rows) : null;
    if (old) this.rows = this.rows.filter((row) => row !== old);
    if (old && random() < 0.3) return;
    if (old && random() < 0.2) {
      this.rows.push({ ...old, coin_type: pick(random, ...COINS), checkedMs: old.armedMs, reachedMs: null, tradesLost: false });
      return;
    }
    const unit = pick(random, "price_quote" as const, "price_usd" as const, "market_cap_usd" as const);
    const count = pick(random, 1, 2, 3, 4, 5) * (unit === "price_quote" ? 1 : pick(random, 1, 2, 3));
    // An account's clock and the chain's are not the same.
    const thousands = unit === "market_cap_usd" ? pick(random, 1, 1, 2) : 0;
    const armedMs = this.now + pick(random, 0, 0, 0, -700, 700);
    this.rows.push({
      alertId: old?.alertId ?? `alert-${this.checkpoint}-${this.rows.length}-${random()}`, coin_type: old && random() < 0.7 ? old.coin_type : pick(random, ...COINS),
      unit, direction: pick(random, "above", "below"), level: written(count, UNITS[unit].places), count, coin_count: thousands ? String(1_000 * thousands) : "1", thousands, armedMs, checkedMs: armedMs, reachedMs: null, tradesLost: false, seen: false,
    });
  }

  /** The chain goes on: several checkpoints, some within one millisecond, each with a trade of a coin or none. */
  chain(): void {
    const { random } = this;
    for (let count = pick(random, 1, 2, 5, 5, random() < 0.1 ? 90 : 10); count > 0; count -= 1) {
      this.now += pick(random, 0, 1, 300, 900);
      this.times[this.checkpoint += 1] = this.now;
      if (random() < 0.4) continue;
      this.tapes.get(pick(random, COINS[0]!, COINS[0]!, COINS[1]!, COINS[2]!))!.push({ checkpoint: this.checkpoint, at: this.now, price: pick(random, 1, 2, 3, 3, 4, 5), cents: random() < 0.1 ? pick(random, null, 0) : pick(random, 1, 2, 2, 3) });
    }
    this.now += pick(random, 0, 0, 5_000, 60_000);
    this.times[this.checkpoint += 1] = this.now;
    if (random() < 0.05) this.cut = Math.max(this.cut, this.checkpoint - pick(random, 20, 100, 200));
    if (!this.bad && random() < 0.02) {
      const coin = pick(random, ...COINS);
      const last = this.tapes.get(coin)!.at(-1);
      if (last) this.bad = { coin, checkpoint: last.checkpoint };
    }
  }

  /** The first trade that reached an alert's level, on the whole chain or from a checkpoint on. */
  truth({ coin_type, armedMs, unit, direction, count, thousands }: Row, from = 1): number | null {
    return this.tapes.get(coin_type)!.find((trade) => {
      const value = UNITS[unit].of(trade, thousands);
      return trade.checkpoint >= from && trade.at >= armedMs && value !== null && (direction === "above" ? value >= count : value <= count);
    })?.at ?? null;
  }

  /** Every alert there is, also those saved long ago. One that lost trades may say a later crossing, but never none that is one. */
  compare(label: string): void {
    for (const row of this.rows) {
      const truth = this.truth(row);
      if (row.tradesLost) assert.ok(row.reachedMs === null || (truth !== null && truth <= row.reachedMs), `${label}: made up ${JSON.stringify(row)}`);
      else if (row.reachedMs !== null) assert.equal(row.reachedMs, truth, `${label}: said ${JSON.stringify(row)}`);
      else assert.ok(truth === null || truth >= row.checkedMs, `${label}: went past ${truth} in ${JSON.stringify(row)}`);
    }
  }

  /**
   * Whether an alert has to wait for the trade that cannot be read. It has not if a trade from before that one reached the
   * level, or if one from after it is older than the alert: that shows that the unread one is too.
   */
  held(row: Row): boolean {
    const { coin, checkpoint: bad } = this.bad ?? { coin: "", checkpoint: 0 };
    if (coin !== row.coin_type || bad < this.cut) return false;
    const truth = this.truth(row, row.tradesLost ? this.cut : 1);
    return (truth === null || truth >= this.times[bad]!) && !this.tapes.get(coin)!.some(({ checkpoint, at }) => checkpoint > bad && at < row.armedMs);
  }

  async step(label: string): Promise<void> {
    const { random } = this;
    this.chain();
    for (let count = pick(random, 0, 1, 1, 2); count > 0; count -= 1) this.owner();
    if (random() < 0.05) this.watches[0] = this.start();
    // Mostly one of them runs, and now and then the other takes over or both do.
    if (random() < 0.1) this.watches.reverse();
    const running = this.watches.slice(0, random() < 0.15 ? 2 : 1).map((watch) => watch.tick(new AbortController().signal));
    for (const go of this.late.filter(() => random() < 0.3)) { this.late.splice(this.late.indexOf(go), 1); go(); }
    // Owners act while a check is going too.
    if (random() < 0.3) { await turn(); this.owner(); }
    await turn();
    this.compare(label);
    this.pending = [...(this.pending ?? []), ...running];
  }
  pending: Promise<unknown>[] = [];

  /** Whether an alert says what it should once all was read: its crossing, or one that was not archived. `compare` tells whether that is one. */
  right(row: Row): boolean {
    if (this.held(row)) return true;
    const truth = this.truth(row, row.tradesLost ? this.cut : 1);
    return row.tradesLost ? row.reachedMs !== null || truth === null : row.reachedMs === truth;
  }

  /** Everything works again but the bad trade: whatever was reached is found in time, by every alert that does not need that one. */
  async end(label: string): Promise<{ found: number; lost: number; held: number }> {
    this.troubled = false;
    // The chain never stands still: what happened in a millisecond is known once that is over.
    this.times[this.checkpoint += 1] = this.now += 1_000;
    for (let tick = 0; tick < TICKS_TO_CATCH_UP && !this.rows.every((row) => this.right(row)); tick += 1) {
      this.late.splice(0).forEach((go) => go());
      await turn(3);
      await Promise.all(this.pending.splice(0));
      for (const watch of this.watches) { await watch.tick(new AbortController().signal); await watch.settled(); }
      this.compare(label);
    }
    for (const row of this.rows) assert.ok(this.right(row), `${label}: ${JSON.stringify(row)} against ${this.truth(row)}`);
    return { found: this.rows.filter(({ reachedMs }) => reachedMs !== null).length, lost: this.rows.filter(({ tradesLost }) => tradesLost).length, held: this.rows.filter((row) => this.held(row)).length };
  }
}

/** Until all that can go on now has. */
const turn = async (rounds = 25) => { for (let count = 0; count < rounds; count += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

test(`in ${HISTORIES} histories made at random, an alert only ever says what the whole chain says`, async () => {
  let found = 0;
  let lost = 0;
  let held = 0;
  let refused = 0;
  for (const seed of [...Array(HISTORIES).keys(), ...FOUND]) {
    const history = new History(seed);
    for (let step = 1; step <= STEPS; step += 1) await history.step(`seed ${seed}, step ${step}`);
    const end = await history.end(`seed ${seed}, end`);
    found += end.found;
    lost += end.lost;
    held += end.held;
    refused += history.refused;
  }
  assert.ok(found > 5 * HISTORIES && refused > HISTORIES && lost > HISTORIES / 5 && lost < found / 5 && held < found / 10, `${found} crossings, ${refused} late saves, ${lost} alerts whose trades are gone, ${held} held up by the bad trade`);
});

/** Many coins with alerts, on a chain where time goes on by a tick at a time and everything answers at once. */
class Market {
  readonly limits: Partial<WatchLimits>;
  readonly coins: readonly string[];
  readonly tapes: Map<string, Trade[]>;
  readonly times = [0, 1_000_000];
  rows: StoredAlert[] = [];
  /** What was asked for in the last tick: pages of trades by coin, in order, and lookups. */
  reads: string[] = [];
  lookups: string[] = [];
  /** Coins whose trades cannot be read, those whose lookup does not end, and whether any is listed. */
  readonly failing = new Set<string>();
  readonly slow = new Set<string>();
  /** The checkpoint of a trade that cannot be read. */
  bad: number | undefined;
  listed = true;
  /** Whether the replica says which coins traded. */
  replicaKnows = true;
  /** Whether alerts are still where their check began when it is saved. */
  taken = true;
  watch: ReturnType<typeof createPriceAlertWatch>;

  constructor(count: number, limits: Partial<WatchLimits> = {}) {
    this.limits = limits;
    this.coins = Array.from({ length: count }, (_, index) => `0x${String(index + 1).padStart(64, "0")}::coin::COIN`);
    this.tapes = new Map(this.coins.map((coin) => [coin, []]));
    this.coins.forEach((coin) => this.alert(coin));
    this.watch = this.start();
  }

  start() {
    return createPriceAlertWatch({
      ...waitingIn(() => this.rows),
      coinOf: async (coin) => {
        this.lookups.push(coin);
        if (this.slow.has(coin)) await new Promise<never>(() => {});
        return this.listed ? coinRow(coin) : null;
      },
      replica: () => ({ read: async (sql: string, [coins, since]: [string[], number[]]) => (sql.includes("checkpoint_headers")
        ? marksOf(this.times, sql, Number(coins))
        : { rows: coins.filter((coin, index) => this.replicaKnows && this.tapes.get(coin)!.some(({ at }) => at >= since[index]!)).map((coin_type) => ({ coin_type })) }),
      }) as unknown as ReadableDatabase,
      market: () => ({
        origin: "https://infra.test", now: () => this.now, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
        fetch: async (input) => {
          const url = new URL(String(input));
          const coin = this.coins.find((type) => decodeURIComponent(url.pathname).includes(type))!;
          this.reads.push(coin);
          return this.failing.has(coin) ? down() : pageOf(this.tapes.get(coin)!, url.searchParams, { applied: this.times.length - 1, at: this.now, now: this.now, cut: 1, bad: this.bad });
        },
      }),
      save: async (checks) => {
        if (!this.taken) return { saved: 0, reached: 0 };
        for (const { alert, checkedMs, reachedMs } of checks) this.rows = this.rows.map((row) => (row.alertId === alert.alertId ? { ...row, checkedMs, reachedMs } : row));
        return { saved: checks.length, reached: checks.filter(({ reachedMs }) => reachedMs !== null).length };
      },
      limits: this.limits,
    });
  }

  get now() { return this.times.at(-1)!; }

  /** An alert that waits for a price of 5 or more. */
  alert(coin_type: string): void {
    const alertId = String(this.rows.length).padStart(6, "0");
    this.rows.push({ alertId, coin_type, unit: "price_quote", direction: "above", level: written(5, 6), coin_count: "1", armedMs: this.now, checkedMs: this.now, reachedMs: null, tradesLost: false, seen: false });
  }

  trade(coin: string, price = 1, count = 1): void {
    for (let index = 0; index < count; index += 1) this.tapes.get(coin)!.push({ checkpoint: this.times.push(this.now + 1) - 1, at: this.now, price, cents: null });
  }

  async tick(): Promise<void> {
    this.times.push(this.now + 5_000);
    [this.reads, this.lookups] = [[], []];
    await this.watch.tick(new AbortController().signal);
    await (this.slow.size ? turn() : this.watch.settled());
  }

  /** Ticks until each of some alerts was reached, or as many as asked for. */
  async ticksUntilReached(alertIds: readonly string[], most: number): Promise<number> {
    let count = 0;
    while (count < most && this.rows.some(({ alertId, reachedMs }) => reachedMs === null && alertIds.includes(alertId))) {
      await this.tick();
      count += 1;
    }
    return count;
  }
}

test("a coin that traded is read at the next tick, a quiet one once a minute", async () => {
  const market = new Market(120);
  await market.tick();
  assert.equal(market.reads.length, 120, "a watch that starts knows nothing yet");
  const traded = market.coins[77]!;
  const reads: string[][] = [];
  for (let count = 0; count < 12; count += 1) {
    market.trade(traded);
    await market.tick();
    reads.push(market.reads);
  }
  assert.ok(reads.every((coins) => coins.includes(traded)));
  assert.equal(reads.flat().filter((coin) => coin !== traded).length, 119);
  assert.equal(new Set(reads.flat()).size, 120);
});

test("a coin whose save was not taken gets its next turn at once", async () => {
  const market = new Market(1);
  await market.tick();
  market.taken = false;
  market.trade(market.coins[0]!);
  market.times.push(market.now + 60_000);
  await market.tick();
  market.replicaKnows = false;
  market.taken = true;
  await market.tick();
  assert.ok(market.reads.length);
});

test("a coin that is slow to look up holds up no other", { timeout: 20_000 }, async () => {
  const market = new Market(120);
  market.slow.add(market.coins[0]!).add(market.coins[1]!);
  await market.tick();
  assert.equal(market.reads.length, 118);
  market.coins.forEach((coin) => { market.trade(coin); });
  await market.tick();
  assert.deepEqual([market.reads.length, market.lookups.length], [118, 0], "what still waits is not started again");
});

test("a coin that is not listed anymore is looked up once a minute", async () => {
  const market = new Market(5);
  market.listed = false;
  const lookups = [];
  for (let count = 0; count < 13; count += 1) { await market.tick(); lookups.push(market.lookups.length); }
  assert.deepEqual([lookups[0], lookups.slice(1, 12).reduce((sum, some) => sum + some, 0), lookups[12]], [5, 0, 5]);
});

/** One worker, and two turns a tick for the coins that are due. */
const TIGHT = { coinsAtOnce: 1, pagesATick: 11, pagesATurn: 5, firstPage: 2, page: 10, alerts: 100 } as const;

test("every coin gets its turn, whatever the others are up to", async () => {
  const market = new Market(24, TIGHT);
  const [busy, failing, healthy] = [market.coins.slice(0, 8), market.coins.slice(8, 16), market.coins.slice(16)];
  failing.forEach((coin) => market.failing.add(coin));
  const go = async () => {
    // More than one turn reads, before the last and since.
    busy.forEach((coin) => { market.trade(coin, 1, 60); });
    await market.tick();
    assert.ok(market.reads.length <= TIGHT.pagesATick, `${market.reads.length} pages in one tick`);
  };
  for (let count = 0; count < 30; count += 1) await go();
  market.replicaKnows = false;
  healthy.forEach((coin) => { market.trade(coin, 5); });
  let count = 0;
  // Without the replica's word it is a quiet coin's minute, and then one turn of each of the 24 coins, two a tick.
  for (; count < 24 && market.rows.some(({ coin_type, reachedMs }) => healthy.includes(coin_type) && reachedMs === null); count += 1) await go();
  assert.ok(count < 24, "a healthy coin did not get its turn");
});

test("a coin's turn costs the same however many alerts it has and whenever they were set", async () => {
  const pages = [];
  for (const alerts of [1, 40]) {
    const market = new Market(1, TIGHT);
    const coin = market.coins[0]!;
    for (let count = 1; count < alerts; count += 1) { market.trade(coin, 1, 5); market.alert(coin); }
    market.trade(coin, 1, 200 - 5 * (alerts - 1));
    market.trade(coin, 5);
    let most = 0;
    let ticks = 0;
    for (; ticks < 100 && market.rows.some(({ reachedMs }) => reachedMs === null); ticks += 1) {
      await market.tick();
      most = Math.max(most, market.reads.length);
    }
    pages.push(most);
    // 201 trades, of which a turn reads up to 42, every other turn goes to the newest, and times that are too long are halved.
    assert.ok(ticks <= 40, `${ticks} ticks for ${alerts} alerts`);
  }
  assert.ok(pages.every((most) => most <= TIGHT.pagesATurn), String(pages));
});

test("alerts set during a long catch-up do not wait for it, and a restart in the middle of it loses at most a turn", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  market.trade(coin, 1, 2_000);
  market.trade(coin, 5);
  for (let count = 0; count < 6; count += 1) await market.tick();
  market.alert(coin);
  market.trade(coin, 5);
  assert.ok(await market.ticksUntilReached(["000001"], 5) < 5, "the new alert waits for the old one's trades");
  let checkedMs = 0;
  for (let count = 0; count < 200 && market.rows[0]!.reachedMs === null; count += 1) {
    if (count % 10 === 9) {
      assert.ok(market.rows[0]!.checkedMs > checkedMs, "nothing was kept");
      checkedMs = market.rows[0]!.checkedMs;
      market.watch = market.start();
    }
    await market.tick();
  }
  assert.notEqual(market.rows[0]!.reachedMs, null);
});

test("a trade that cannot be read holds up no alert that does not need it", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  for (let count = 0; count < 20; count += 1) { market.trade(coin, 1, 8); market.alert(coin); }
  market.trade(coin, 5);
  market.trade(coin);
  market.bad = market.times.length - 1;
  // Whether that one came after these were set cannot be told, so they wait for it.
  for (let count = 0; count < 10; count += 1) { market.times.push(market.now + 1_000); market.alert(coin); }
  market.trade(coin, 1, 60);
  const ticks = await market.ticksUntilReached(market.rows.slice(0, 21).map(({ alertId }) => alertId), 200);
  assert.ok(ticks <= 60, `${ticks} ticks`);
  assert.ok(market.rows.slice(21).every(({ reachedMs }) => reachedMs === null));
});

test("the limits leave a turn room to close in on a trade that cannot be read", () => {
  const { pagesATick, pagesATurn, page, coinsAtOnce } = PRICE_ALERT_LIMITS;
  // Pages are cut to a fifth after each failure, and up to four of a size can be read before the next one.
  let worst = 0;
  for (let size = page; size >= 1; size = Math.floor(size / 5)) worst += size === page ? 1 : 5;
  assert.ok(worst <= pagesATurn && coinsAtOnce * pagesATurn <= pagesATick, `${worst} pages`);
});
