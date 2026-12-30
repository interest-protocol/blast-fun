import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import type { CheckedAlert, StoredAlert } from "./store.ts";
import { createPriceAlertWatch } from "./watch.ts";

/**
 * The watch against the chain itself. Two processes share one store and take over from each other at random, engines are at
 * different points and change between pages, answers and saves come steps late or never, and owners move, delete and set
 * alerts meanwhile. Whatever happened, an alert may only ever say what the whole chain says: its first trade past the level.
 *
 * What is expected comes from a list of trades in small whole numbers, compared as whole numbers. Nothing of the watch, of
 * how it counts time, or of its prices is used for it.
 */

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const COINS = ["a", "b", "c"].map((letter) => `0x${letter.repeat(64)}::coin::COIN`);
/** Histories the suite runs, and steps in each. */
const HISTORIES = 300;
const STEPS = 40;

/** One trade: `price` thousandths of a quote atom per coin atom, at a rate of `cents` per whole quote coin, or none. */
type Trade = Readonly<{ checkpoint: number; at: number; price: number; cents: number | null }>;

/**
 * Coins have 6 decimals and quotes 9, and 1,000 coins circulate. So a price of 1 is 0.000001 quote coins, at 1 cent it is
 * $0.00000001, and all coins together are worth $0.00001. Each unit counts in those.
 */
const UNITS = {
  price_quote: { places: 6, of: ({ price }: Trade) => price },
  price_usd: { places: 8, of: ({ price, cents }: Trade) => (cents === null ? null : price * cents) },
  market_cap_usd: { places: 5, of: ({ price, cents }: Trade) => (cents === null ? null : price * cents) },
} as const;
const SUPPLY = String(1_000 * 10 ** 6);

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

/** An alert as stored, with its level as a whole number too. */
type Row = StoredAlert & Readonly<{ count: number }>;

class History {
  readonly random: () => number;
  now = 1_000_000;
  checkpoint = 1;
  readonly tapes = new Map<string, Trade[]>(COINS.map((coin) => [coin, []]));
  /** The time of each checkpoint, by its number. */
  readonly times = [0, 1_000_000];
  rows: Row[] = [];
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
      waitingCoins: async () => [...new Set(this.rows.filter(({ reachedMs }) => reachedMs === null).map(({ coin_type }) => coin_type))],
      waitingAlerts: async (coins) => this.rows.filter(({ reachedMs, coin_type }) => reachedMs === null && coins.includes(coin_type)),
      coinOf: async (coin_type) => {
        await this.arrive();
        if (this.chance(0.05)) throw new Error("no lookup");
        return { card: { coin_type, presale_id: null, decimals: 6 }, launched: true, circulating: this.chance(0.1) ? null : SUPPLY, venue: "cetus", poolId: null, quote: { coinType: QUOTE, decimals: 9 } } as ListedCoinMarket;
      },
      replica: () => ({ read: async (_sql: string, [coins, since]: [string[], number[]]) => {
        if (this.chance(0.2)) throw new Error("no replica");
        const seen = this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 3) : 0);
        return { rows: coins.filter((coin, index) => this.tapes.get(coin)!.some(({ checkpoint, at }) => checkpoint <= seen && at >= since[index]!)).map((coin_type) => ({ coin_type })) };
      } }) as unknown as ReadableDatabase,
      market: () => ({ origin: "https://infra.test", fetch: async (input) => { const answer = this.answer(new URL(String(input))); await this.arrive(); return answer; }, now: () => this.now, timeoutMs: 60_000, statusCacheMs: 0, expected: null }),
      save: async (checks) => { await this.arrive(); if (this.chance(0.05)) throw new Error("not saved"); this.save(checks); await this.arrive(); },
      coinsAtOnce: 2,
    });
  }

  /** A page from an engine that is some checkpoints behind, in whatever state it is. */
  answer(url: URL): Response {
    if (this.chance(0.07)) return Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });
    const applied = Math.max(1, this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 1, 2, 6, 60) : 0));
    const coin = COINS.find((type) => decodeURIComponent(url.pathname).includes(type))!;
    const [before, limit] = [Number(url.searchParams.get("before")?.split(":")[0] ?? Infinity), Number(url.searchParams.get("limit"))];
    const held = this.tapes.get(coin)!.filter(({ checkpoint }) => checkpoint <= applied && checkpoint < before);
    const archived = this.chance(0.04) ? Math.floor(held.length / pick(this.random, 1, 2)) : 0;
    const some = held.slice(archived).slice(-limit).reverse();
    return Response.json({
      ...(archived && some.length < limit ? { archived_before: `${held[archived]?.checkpoint ?? before}:0:0:0` } : {}),
      trades: some.map(({ checkpoint, at, price, cents }) => ({
        cursor: `${checkpoint}:0:0:0`, checkpoint, timestamp_ms: at, digest: "1".repeat(44), pool_key: `bluefin:0x${"c".repeat(64)}`, venue: "bluefin", trader: null, side: "buy", kind: "swap",
        quote: QUOTE, quote_amount: "7", meme_amount: "1", price: written(price, 3), market_cap: null, inputs: null, labels: [],
        ...(cents === null ? { usd: null, volume_usd: null } : { usd: checkpoint % 4 === 0 ? null : { price: String(cents), expo: -2, publish_time: 1, age_ms: 0 }, volume_usd: written(7 * cents, 11) }),
        venue_swap: { amount_in: "1", amount_out: "1", ref_amount: null, before_sqrt_price: "1", after_sqrt_price: "1", a_to_b: true },
      })),
      provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: applied, timestamp_ms: this.times[applied]!, observed_ms: this.now, lag_ms: 0 },
    });
  }

  /** What the store's statement does (`saveChecks`, whose own tests run it). */
  save(checks: readonly CheckedAlert[]): void {
    for (const { alert, checkedMs, reachedMs } of checks) {
      const index = this.rows.findIndex((row) => row.reachedMs === null && (["alertId", "coin_type", "unit", "direction", "level", "armedMs", "checkedMs"] as const).every((column) => row[column] === alert[column]));
      if (index < 0) this.refused += 1;
      else this.rows[index] = { ...this.rows[index]!, checkedMs, reachedMs };
    }
  }

  /** An owner sets an alert, moves one, deletes one, or deletes one and sets it again with the same id, on any coin, also within the same millisecond. */
  owner(): void {
    const { random } = this;
    const old = this.rows.length && random() < 0.4 ? pick(random, ...this.rows) : null;
    if (old) this.rows = this.rows.filter((row) => row !== old);
    if (old && random() < 0.3) return;
    if (old && random() < 0.2) {
      this.rows.push({ ...old, coin_type: pick(random, ...COINS), checkedMs: old.armedMs, reachedMs: null });
      return;
    }
    const unit = pick(random, "price_quote" as const, "price_usd" as const, "market_cap_usd" as const);
    const count = pick(random, 1, 2, 3, 4, 5) * (unit === "price_quote" ? 1 : pick(random, 1, 2, 3));
    // An account's clock and the chain's are not the same.
    const armedMs = this.now + pick(random, 0, 0, 0, -700, 700);
    this.rows.push({
      alertId: old?.alertId ?? `alert-${this.checkpoint}-${this.rows.length}-${random()}`, coin_type: old && random() < 0.7 ? old.coin_type : pick(random, ...COINS),
      unit, direction: pick(random, "above", "below"), level: written(count, UNITS[unit].places), count, armedMs, checkedMs: armedMs, reachedMs: null, seen: false,
    });
  }

  /** The chain goes on: several checkpoints, some within one millisecond, each with a trade of a coin or none. */
  chain(): void {
    const { random } = this;
    for (let count = pick(random, 1, 2, 5, 5, random() < 0.1 ? 90 : 10); count > 0; count -= 1) {
      this.now += pick(random, 0, 1, 300, 900);
      this.times[this.checkpoint += 1] = this.now;
      if (random() < 0.4) continue;
      this.tapes.get(pick(random, COINS[0]!, COINS[0]!, COINS[1]!, COINS[2]!))!.push({ checkpoint: this.checkpoint, at: this.now, price: pick(random, 1, 2, 3, 3, 4, 5), cents: random() < 0.1 ? null : pick(random, 1, 2, 2, 3) });
    }
    this.now += pick(random, 0, 0, 5_000, 60_000);
    this.times[this.checkpoint += 1] = this.now;
  }

  /** The first trade that reached an alert's level, on the whole chain. */
  truth({ coin_type, armedMs, unit, direction, count }: Row): number | null {
    return this.tapes.get(coin_type)!.find((trade) => {
      const value = UNITS[unit].of(trade);
      return trade.at >= armedMs && value !== null && (direction === "above" ? value >= count : value <= count);
    })?.at ?? null;
  }

  /** Every alert there is, also those saved long ago. */
  compare(label: string): void {
    for (const row of this.rows) {
      const truth = this.truth(row);
      if (row.reachedMs !== null) assert.equal(row.reachedMs, truth, `${label}: said ${JSON.stringify(row)}`);
      else assert.ok(truth === null || truth >= row.checkedMs, `${label}: went past ${truth} in ${JSON.stringify(row)}`);
    }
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

  /** Everything works again: whatever was reached is found. */
  async end(label: string): Promise<number> {
    this.troubled = false;
    for (let round = 0; round < 4; round += 1) {
      this.late.splice(0).forEach((go) => go());
      await turn();
      await Promise.all(this.pending.splice(0));
      for (const watch of this.watches) { await watch.tick(new AbortController().signal); await watch.settled(); }
      this.compare(label);
    }
    for (const row of this.rows) assert.equal(row.reachedMs, this.truth(row), `${label}: ${JSON.stringify(row)}`);
    return this.rows.filter(({ reachedMs }) => reachedMs !== null).length;
  }
}

/** Until all that can go on now has. */
const turn = async () => { for (let count = 0; count < 25; count += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

test(`in ${HISTORIES} histories made at random, an alert only ever says what the whole chain says`, async () => {
  let found = 0;
  let refused = 0;
  for (let seed = 1; seed <= HISTORIES; seed += 1) {
    const history = new History(seed);
    for (let step = 1; step <= STEPS; step += 1) await history.step(`seed ${seed}, step ${step}`);
    found += await history.end(`seed ${seed}, end`);
    refused += history.refused;
  }
  assert.ok(found > 5 * HISTORIES && refused > HISTORIES, `${found} crossings, ${refused} late saves`);
});

/** A watch over `coins` coins with an alert each, where nothing trades. `reads` holds the coins read, in order. */
function quietCoins(count: number) {
  const coins = Array.from({ length: count }, (_, index) => `0x${String(index + 1).padStart(64, "0")}::coin::COIN`);
  const reads: string[] = [];
  const lookups: string[] = [];
  /** The coins that trade, those whose lookup does not end, and whether any is listed. */
  const market = { traded: [] as string[], slow: new Set<string>(), listed: true };
  const watch = createPriceAlertWatch({
    waitingCoins: async () => coins,
    waitingAlerts: async (types) => types.map((coin_type): StoredAlert => ({ alertId: coin_type, coin_type, unit: "price_quote", direction: "above", level: "1", armedMs: 0, checkedMs: 0, reachedMs: null, seen: false })),
    coinOf: async (coin_type) => {
      lookups.push(coin_type);
      if (market.slow.has(coin_type)) await new Promise<never>(() => {});
      return market.listed ? { card: { coin_type, presale_id: null, decimals: 0 }, launched: true, circulating: "1", venue: "cetus", poolId: null, quote: { coinType: QUOTE, decimals: 0 } } as ListedCoinMarket : null;
    },
    replica: () => ({ read: async () => ({ rows: market.traded.map((coin_type) => ({ coin_type })) }) }) as unknown as ReadableDatabase,
    market: () => ({
      origin: "https://infra.test", now: () => 100_000, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
      fetch: async (input) => {
        reads.push(coins.find((coin) => decodeURIComponent(String(input)).includes(coin))!);
        return Response.json({ trades: [], provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1, timestamp_ms: 100_000, observed_ms: 100_000, lag_ms: 0 } });
      },
    }),
    save: async () => {},
    coinsAtOnce: 4,
  });
  const tick = async () => { reads.length = 0; lookups.length = 0; await watch.tick(new AbortController().signal); await turn(); return { reads: [...reads], lookups: [...lookups] }; };
  return { coins, market, tick };
}

test("a coin that traded is read at once and first, a quiet one within a minute", async () => {
  const { coins, market, tick } = quietCoins(120);
  assert.equal((await tick()).reads.length, 120, "a watch that starts knows nothing yet");
  const traded = coins[77]!;
  const quiet = new Set<string>();
  for (let count = 0; count < 12; count += 1) {
    market.traded = [traded];
    const { reads } = await tick();
    assert.equal(reads[0], traded);
    assert.ok(reads.length <= 11, `${reads.length} reads`);
    reads.forEach((coin) => quiet.add(coin));
  }
  assert.equal(quiet.size, 120);
});

test("a coin that is slow to look up holds up no other", { timeout: 20_000 }, async () => {
  const { coins, market, tick } = quietCoins(120);
  market.slow.add(coins[0]!).add(coins[1]!);
  assert.equal((await tick()).reads.length, 118);
  market.traded = [...coins];
  const again = await tick();
  assert.deepEqual([again.reads.length, again.lookups.length], [118, 118], "what still waits is not started again");
});

test("a coin that is not listed anymore is looked up once a minute", async () => {
  const { market, tick } = quietCoins(120);
  market.listed = false;
  assert.deepEqual([await tick(), await tick()].map(({ reads, lookups }) => [reads.length, lookups.length]), [[0, 120], [0, 10]]);
});
