import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import type { CheckedAlert, StoredAlert } from "./store.ts";
import { createPriceAlertWatch, PRICE_ALERT_PAGES_A_TURN } from "./watch.ts";

/**
 * The watch against the chain itself. Two processes share one store and take over from each other at random, engines are at
 * different points and change between pages, answers and saves come steps late or never, and owners move, delete and set
 * alerts meanwhile. Old trades are archived, pages are served twice, and a long way back takes several turns. Whatever happened,
 * an alert may only ever say what the whole chain says: its first trade past the level.
 *
 * What is expected comes from a list of trades in small whole numbers, compared as whole numbers. Nothing of the watch, of
 * how it counts time, or of its prices is used for it.
 */

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const COINS = ["a", "b", "c"].map((letter) => `0x${letter.repeat(64)}::coin::COIN`);
/** Histories the suite runs, and steps in each. */
const HISTORIES = 300;
const STEPS = 40;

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
      waitingAlerts: async (coin) => this.rows.filter(({ reachedMs, coin_type }) => reachedMs === null && coin === coin_type),
      coinOf: async (coin_type) => {
        await this.arrive();
        if (this.chance(0.05)) throw new Error("no lookup");
        return { card: { coin_type, presale_id: null, decimals: 6 }, launched: true, circulating: null, venue: "cetus", poolId: null, quote: { coinType: QUOTE, decimals: 9 } } as ListedCoinMarket;
      },
      replica: () => ({ read: async (sql: string, [coins, since]: [string[], number[]]) => {
        if (this.chance(0.2)) throw new Error("no replica");
        if (sql.includes("checkpoint_headers")) return { rows: this.times.slice(Number(coins), Number(coins) + 1).map((at) => ({ timestamp_ms: String(at) })) };
        const seen = this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 3) : 0);
        return { rows: coins.filter((coin, index) => this.tapes.get(coin)!.some(({ checkpoint, at }) => checkpoint <= seen && at >= since[index]!)).map((coin_type) => ({ coin_type })) };
      } }) as unknown as ReadableDatabase,
      market: () => ({ origin: "https://infra.test", fetch: async (input) => { const answer = this.answer(new URL(String(input))); await this.arrive(); return answer; }, now: () => this.now, timeoutMs: 60_000, statusCacheMs: 0, expected: null }),
      save: async (checks) => { await this.arrive(); if (this.chance(0.05)) throw new Error("not saved"); this.save(checks); await this.arrive(); },
      coinsAtOnce: 2,
      pagesATurn: 1,
    });
  }

  /** A page from an engine that is some checkpoints behind, in whatever state it is. */
  answer(url: URL): Response {
    if (this.chance(0.07)) return Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });
    const applied = Math.max(1, this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 1, 2, 6, 60) : 0));
    const coin = COINS.find((type) => decodeURIComponent(url.pathname).includes(type))!;
    const limit = Number(url.searchParams.get("limit"));
    // Now and then it serves the newest page again.
    const before = this.chance(0.03) ? Infinity : Number(url.searchParams.get("before")?.split(":")[0] ?? Infinity);
    // It is still deleting what it archived: every other trade is gone.
    const some = this.tapes.get(coin)!.filter(({ checkpoint }) => checkpoint <= applied && checkpoint < before && (checkpoint >= this.cut || checkpoint % 2)).slice(-limit).reverse();
    return Response.json({
      ...(this.cut > 1 && (some.length < limit || some.at(-1)!.checkpoint < this.cut) ? { archived_before: `${this.cut}:0:0:0` } : {}),
      trades: some.map(({ checkpoint, at, price, cents }) => tradeRow(checkpoint, at, written(price, 3), cents === null
        ? { usd: null, volume_usd: checkpoint % 2 ? null : "1" }
        : { usd: { price: String(cents), expo: -2, publish_time: 1, age_ms: 0 }, volume_usd: cents ? written(7 * cents, 11) : "0" })),
      provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: applied, timestamp_ms: this.times[applied]!, observed_ms: this.now, lag_ms: 0 },
    });
  }

  /** What the store's statement does (`saveChecks`, whose own tests run it). */
  save(checks: readonly CheckedAlert[]): void {
    for (const { alert, checkedMs, reachedMs } of checks) {
      const index = this.rows.findIndex((row) => row.reachedMs === null && (["alertId", "coin_type", "unit", "direction", "level", "coin_count", "armedMs", "checkedMs"] as const).every((column) => row[column] === alert[column]));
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
    const thousands = unit === "market_cap_usd" ? pick(random, 1, 1, 2) : 0;
    const armedMs = this.now + pick(random, 0, 0, 0, -700, 700);
    this.rows.push({
      alertId: old?.alertId ?? `alert-${this.checkpoint}-${this.rows.length}-${random()}`, coin_type: old && random() < 0.7 ? old.coin_type : pick(random, ...COINS),
      unit, direction: pick(random, "above", "below"), level: written(count, UNITS[unit].places), count, coin_count: thousands ? String(1_000 * thousands) : "1", thousands, armedMs, checkedMs: armedMs, reachedMs: null, seen: false,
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
  }

  /** The first trade that reached an alert's level, on the whole chain. */
  truth({ coin_type, armedMs, unit, direction, count, thousands }: Row): number | null {
    return this.tapes.get(coin_type)!.find((trade) => {
      const value = UNITS[unit].of(trade, thousands);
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

  /** Everything works again: whatever was reached is found, unless trades that an alert still needed are gone. */
  async end(label: string): Promise<{ found: number; lost: number }> {
    this.troubled = false;
    for (let round = 0; round < 6; round += 1) {
      this.late.splice(0).forEach((go) => go());
      await turn();
      await Promise.all(this.pending.splice(0));
      for (const watch of this.watches) { await watch.tick(new AbortController().signal); await watch.settled(); }
      this.compare(label);
    }
    const lost = this.rows.filter((row) => row.reachedMs === null && this.truth(row) !== null && this.cut > 1 && row.checkedMs <= this.times[this.cut]!);
    for (const row of this.rows) if (!lost.includes(row)) assert.equal(row.reachedMs, this.truth(row), `${label}: ${JSON.stringify(row)}`);
    return { found: this.rows.filter(({ reachedMs }) => reachedMs !== null).length, lost: lost.length };
  }
}

/** Until all that can go on now has. */
const turn = async () => { for (let count = 0; count < 25; count += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

test(`in ${HISTORIES} histories made at random, an alert only ever says what the whole chain says`, async () => {
  let found = 0;
  let lost = 0;
  let refused = 0;
  for (let seed = 1; seed <= HISTORIES; seed += 1) {
    const history = new History(seed);
    for (let step = 1; step <= STEPS; step += 1) await history.step(`seed ${seed}, step ${step}`);
    const end = await history.end(`seed ${seed}, end`);
    found += end.found;
    lost += end.lost;
    refused += history.refused;
  }
  assert.ok(found > 5 * HISTORIES && refused > HISTORIES && lost < found / 10, `${found} crossings, ${refused} late saves, ${lost} alerts whose trades are gone`);
});

/** A watch over `count` coins with an alert each, where nothing trades. `reads` holds the coins read, in order. */
function quietCoins(count: number) {
  const coins = Array.from({ length: count }, (_, index) => `0x${String(index + 1).padStart(64, "0")}::coin::COIN`);
  const reads: string[] = [];
  const lookups: string[] = [];
  /** The coins that trade, those whose lookup does not end, whether any is listed, and one with this many trades since its alert. */
  const market = { traded: [] as string[], slow: new Set<string>(), listed: true, long: { coin: "", trades: 0 } };
  const watch = createPriceAlertWatch({
    waitingCoins: async () => coins,
    waitingAlerts: async (coin_type): Promise<StoredAlert[]> => [{ alertId: coin_type, coin_type, unit: "price_quote", direction: "above", level: "1", coin_count: "1", armedMs: 0, checkedMs: 0, reachedMs: null, seen: false }],
    coinOf: async (coin_type) => {
      lookups.push(coin_type);
      if (market.slow.has(coin_type)) await new Promise<never>(() => {});
      return market.listed ? { card: { coin_type, presale_id: null, decimals: 0 }, launched: true, circulating: "1", venue: "cetus", poolId: null, quote: { coinType: QUOTE, decimals: 0 } } as ListedCoinMarket : null;
    },
    replica: () => ({ read: async () => ({ rows: market.traded.map((coin_type) => ({ coin_type })) }) }) as unknown as ReadableDatabase,
    market: () => ({
      origin: "https://infra.test", now: () => 100_000, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
      fetch: async (input) => {
        const [path, search] = decodeURIComponent(String(input)).split("?") as [string, string];
        const coin = coins.find((type) => path.includes(type))!;
        reads.push(coin);
        const asked = new URLSearchParams(search);
        const newest = coin === market.long.coin ? Number(asked.get("before")?.split(":")[0] ?? market.long.trades + 1) - 1 : 0;
        const trades = Array.from({ length: Math.min(newest, Number(asked.get("limit"))) }, (_, index) => tradeRow(newest - index, 50_000, "0.5", { usd: null, volume_usd: null }));
        return Response.json({ trades, provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1_000_000, timestamp_ms: 100_000, observed_ms: 100_000, lag_ms: 0 } });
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

test("a coin with a long way back takes its share of each tick until it is done", async () => {
  const { coins, market, tick } = quietCoins(120);
  market.long = { coin: coins[5]!, trades: 10_000 };
  const pages = [];
  for (let count = 0; count < 4; count += 1) pages.push((await tick()).reads.filter((coin) => coin === coins[5]).length);
  // 10 and 50 trades, then 200 a page: 52 pages, and the last says that there are no more.
  assert.deepEqual(pages, [PRICE_ALERT_PAGES_A_TURN, PRICE_ALERT_PAGES_A_TURN, 12, 0]);
});
