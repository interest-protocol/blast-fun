import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import type { CoinState, CoinTurn, SavedTurn, Unread, WaitingAlert } from "./store.ts";
import { createPriceAlertWatch, needed, PRICE_ALERT_LIMITS, type WatchLimits } from "./watch.ts";

/**
 * The watch against the chain itself. Two processes share one store and take over from each other at random, engines are at
 * different points and change between pages, answers and saves come steps late or never, and owners move, delete and set
 * alerts meanwhile. Old trades are archived, pages are served twice, some trades cannot be read at all, and more trades come
 * than a turn may read. Whatever happened, an alert may only ever say what the whole chain says: its first trade past the
 * level, or that it may have missed one. Once things work again, each says so within a set number of ticks. And once the trades
 * that could not be read can be, only what was archived is still missing.
 *
 * What is expected comes from a list of trades in small whole numbers, compared as whole numbers. Nothing of the watch, of
 * how it counts time, or of its prices is used for it.
 */

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const COINS = ["a", "b", "c"].map((letter) => `0x${letter.repeat(64)}::coin::COIN`);
/** Histories the suite runs, and steps in each. */
const HISTORIES = 100;
const STEPS = 40;
/** Ticks within which every alert is right once things work again. */
const TICKS_TO_CATCH_UP = 12;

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

type Tape = readonly Trade[];
type Engine = Readonly<{ applied: number; at: number; now: number; cut: number; bad: ReadonlySet<number> }>;

/** What blast-infra answers to a trades request, or null when it cannot because of the `bad` trades. */
function pageOf(tape: Tape, asked: URLSearchParams, { applied, at, now, cut, bad }: Engine): Response {
  const before = asked.get("before");
  // It is still deleting what it archived: every other trade is gone.
  const some = tape.filter(({ checkpoint }) => checkpoint <= applied && (!before || compareEventCursors(`${checkpoint}:0:0:0`, before) < 0) && (checkpoint >= cut || (checkpoint % 2 && !bad.has(checkpoint)))).slice(-Number(asked.get("limit"))).reverse();
  if (some.some(({ checkpoint }) => bad.has(checkpoint))) return down();
  return Response.json({
    ...(cut > 1 && (some.length < Number(asked.get("limit")) || some.at(-1)!.checkpoint < cut) ? { archived_before: `${cut}:0:0:0` } : {}),
    trades: some.map(({ checkpoint, at: tradedMs, price, cents }) => tradeRow(checkpoint, tradedMs, written(price, 3), cents === null
      ? { usd: null, volume_usd: checkpoint % 2 ? null : "1" }
      : { usd: { price: String(cents), expo: -2, publish_time: 1, age_ms: 0 }, volume_usd: cents ? written(7 * cents, 11) : "0" })),
    provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: applied, timestamp_ms: at, observed_ms: now, lag_ms: 0 },
  });
}
const down = () => Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });

/** What the replica answers when asked for the time of a checkpoint, or which of some coins traded. */
function replicaRows(times: readonly number[], tapes: ReadonlyMap<string, Tape>, seen: number, sql: string, [asked, since]: readonly [unknown, readonly number[]]) {
  if (sql.includes("checkpoint_headers")) return Number(asked) <= seen ? [{ timestamp_ms: String(times[Math.max(1, Number(asked))]) }] : [];
  return (asked as string[]).filter((coin, index) => tapes.get(coin)!.some(({ checkpoint, at }) => checkpoint <= seen && at >= since[index]!)).map((coin_type) => ({ coin_type }));
}

const coinRow = (coin_type: string) =>
  ({ card: { coin_type, presale_id: null, decimals: 6 }, launched: true, circulating: null, venue: "cetus", poolId: null, quote: { coinType: QUOTE, symbol: "Q", decimals: 9 } }) as ListedCoinMarket;

/** An alert as stored. */
type Row = WaitingAlert & Readonly<{ coin_type: string; reachedMs: number | null; tradesLost: boolean }>;

/** What the statements of `store.ts` do, whose own tests run them. */
class Store<Stored extends Row> {
  rows: Stored[] = [];
  readonly coins = new Map<string, Readonly<{ readMs: number; turnNo: string; unread: readonly Unread[] }>>();
  numbers = 0;
  /** Saves of a turn that another process had gone on from. */
  refused = 0;

  number = () => String((this.numbers += 1));

  put(row: Omit<Stored, "setNo" | "quoteType" | "reachedMs" | "tradesLost">): void {
    const coin = this.coins.get(row.coin_type) ?? { readMs: row.armedMs, turnNo: this.number(), unread: [] };
    this.coins.set(row.coin_type, { ...coin, readMs: Math.min(coin.readMs, row.armedMs) });
    this.rows.push({ quoteType: row.unit === "price_quote" ? QUOTE : null, ...row, setNo: this.number(), reachedMs: null, tradesLost: false } as unknown as Stored);
  }

  waiting = (coin: string) => this.rows.filter(({ coin_type, reachedMs }) => coin_type === coin && reachedMs === null);

  waitingCoins = async () => [...this.coins].map(([coinType, { readMs }]) => ({ coinType, readMs }));

  state(coinType: string): CoinState | null {
    const coin = this.coins.get(coinType);
    return coin ? { coinType, ...coin, alerts: this.waiting(coinType) } : null;
  }

  drop(coinType: string): void { if (!this.waiting(coinType).length) this.coins.delete(coinType); }

  save({ state: { coinType, turnNo, alerts }, throughMs, unread, reached }: CoinTurn): SavedTurn {
    let count = 0;
    for (const { alert, reachedMs, tradesLost } of reached) {
      const index = this.rows.findIndex((row) => row.setNo === alert.setNo && row.reachedMs === null);
      if (index < 0) continue;
      this.rows[index] = { ...this.rows[index]!, reachedMs, tradesLost };
      count += 1;
    }
    const last = Math.max(0, ...alerts.map(({ setNo }) => Number(setNo)));
    const coin = this.coins.get(coinType);
    if (coin?.turnNo !== turnNo) { this.refused += 1; return { readMs: null, reached: count }; }
    const readMs = Math.min(throughMs, ...this.waiting(coinType).filter(({ setNo }) => Number(setNo) > last).map(({ armedMs }) => armedMs));
    this.coins.set(coinType, { readMs, turnNo: this.number(), unread });
    return { readMs, reached: count };
  }

  /** What an alert's owner is told of it. */
  told({ coin_type, armedMs, reachedMs, tradesLost }: Row): Readonly<{ checkedMs: number; tradesLost: boolean }> {
    if (reachedMs !== null) return { checkedMs: reachedMs, tradesLost };
    const { readMs, unread } = this.coins.get(coin_type)!;
    const own = unread.filter(({ toMs }) => toMs > armedMs);
    return { checkedMs: Math.max(armedMs, Math.min(readMs, ...own.filter(({ failed }) => failed === null).map(({ fromMs }) => fromMs))), tradesLost: own.some(({ failed }) => failed !== null) };
  }
}

/** One with its level as a whole number too, and the thousands of coins there were when it was set. */
type Counted = Row & Readonly<{ count: number; thousands: number }>;

class History {
  readonly random: () => number;
  now = 1_000_000;
  checkpoint = 1;
  readonly tapes = new Map<string, Trade[]>(COINS.map((coin) => [coin, []]));
  /** The time of each checkpoint, by its number. */
  readonly times = [0, 1_000_000];
  readonly store = new Store<Counted>();
  /** The first checkpoint whose trades are not archived. */
  cut = 1;
  /** Trades that no engine can serve. */
  readonly bad = new Set<number>();
  /** Turned off at the end, when everything works again. */
  troubled = true;
  /** Answers and saves that are on their way. */
  late: (() => void)[] = [];
  watches: ReturnType<typeof createPriceAlertWatch>[];
  constructor(seed: number) {
    this.random = seeded(seed);
    this.watches = [this.start(), this.start()];
  }

  chance = (part: number) => this.troubled && this.random() < part;

  /** Lets something through now or some steps later. */
  arrive = async () => { if (this.chance(0.2)) await new Promise<void>((resolve) => { this.late.push(resolve); }); };

  start() {
    return createPriceAlertWatch({
      waitingCoins: this.store.waitingCoins,
      coinState: async (coin) => { const state = this.store.state(coin); await this.arrive(); return state; },
      coinOf: async (coin) => {
        await this.arrive();
        if (this.chance(0.05)) throw new Error("no lookup");
        return coinRow(coin);
      },
      replica: () => ({ read: async (sql: string, values: [unknown, number[]]) => {
        if (this.chance(0.2)) throw new Error("no replica");
        return { rows: replicaRows(this.times, this.tapes, this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 3) : 0), sql, values) };
      } }) as unknown as ReadableDatabase,
      market: () => ({ origin: "https://infra.test", fetch: async (input) => { const answer = this.answer(new URL(String(input))); await this.arrive(); return answer; }, now: () => this.now, timeoutMs: 60_000, statusCacheMs: 0, expected: null }),
      save: async (turn) => { await this.arrive(); if (this.chance(0.05)) throw new Error("not saved"); const saved = this.store.save(turn); await this.arrive(); return saved; },
      drop: async (coin) => { await this.arrive(); this.store.drop(coin); },
      limits: { coinsAtOnce: 2, pagesATick: 11, pagesATurn: 5, firstPage: 2, page: 4, unread: 2 },
      now: () => this.now,
    });
  }

  /** A page from an engine that is some checkpoints behind, in whatever state it is. */
  answer(url: URL): Response {
    if (this.chance(0.07)) return down();
    const applied = Math.max(1, this.checkpoint - (this.troubled ? pick(this.random, 0, 0, 1, 2, 6, 60) : 0));
    const coin = COINS.find((type) => decodeURIComponent(url.pathname).includes(type))!;
    // Now and then it serves the newest page again.
    if (this.chance(0.03)) url.searchParams.delete("before");
    return pageOf(this.tapes.get(coin)!, url.searchParams, { applied, at: this.times[applied]!, now: this.now, cut: this.cut, bad: this.bad });
  }

  /** An owner sets an alert, moves one, deletes one, or deletes one and sets it again with the same id, on any coin, also within the same millisecond. */
  owner(): void {
    const { random, store } = this;
    const old = store.rows.length && random() < 0.4 ? pick(random, ...store.rows) : null;
    if (old) store.rows = store.rows.filter((row) => row !== old);
    if (old && random() < 0.3) return;
    if (old && random() < 0.2) { store.put({ ...old, coin_type: pick(random, ...COINS) }); return; }
    const unit = pick(random, "price_quote" as const, "price_usd" as const, "market_cap_usd" as const);
    const count = pick(random, 1, 2, 3, 4, 5) * (unit === "price_quote" ? 1 : pick(random, 1, 2, 3));
    const thousands = unit === "market_cap_usd" ? pick(random, 1, 1, 2) : 0;
    store.put({
      alertId: old?.alertId ?? `alert-${this.checkpoint}-${store.rows.length}-${random()}`, coin_type: old && random() < 0.7 ? old.coin_type : pick(random, ...COINS),
      unit, direction: pick(random, "above", "below"), level: written(count, UNITS[unit].places), count, coin_count: thousands ? String(1_000 * thousands) : "1", thousands,
      // An account's clock and the chain's are not the same.
      armedMs: this.now + pick(random, 0, 0, 0, -700, 700),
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
    if (random() < 0.03) {
      const last = this.tapes.get(pick(random, ...COINS))!.at(-1);
      if (last) this.bad.add(last.checkpoint);
    }
  }

  /** The trades that reach an alert's level. */
  crossings({ coin_type, armedMs, unit, direction, count, thousands }: Counted): readonly Trade[] {
    return this.tapes.get(coin_type)!.filter((trade) => {
      const value = UNITS[unit].of(trade, thousands);
      return trade.at >= armedMs && value !== null && (direction === "above" ? value >= count : value <= count);
    });
  }

  /** Every alert there is, also those reached long ago. One that may have missed trades may say a later crossing, but never none that is one. */
  compare(label: string): void {
    for (const row of this.store.rows) {
      const crossings = this.crossings(row);
      const truth = crossings[0]?.at ?? null;
      const { checkedMs, tradesLost } = this.store.told(row);
      if (row.reachedMs !== null) assert.ok(tradesLost ? crossings.some(({ at }) => at === row.reachedMs) : row.reachedMs === truth, `${label}: said ${JSON.stringify(row)} for ${truth}`);
      else assert.ok(tradesLost || truth === null || truth >= checkedMs, `${label}: went past ${truth} in ${JSON.stringify([row, this.store.coins.get(row.coin_type)])}`);
    }
  }

  async step(label: string): Promise<void> {
    const { random } = this;
    this.chain();
    for (let count = pick(random, 0, 1, 1, 2); count > 0; count -= 1) this.owner();
    if (random() < 0.2) this.watches[0] = this.start();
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

  /** Whether a waiting alert is told of all there is: only trades that are archived, or that cannot be read, may still be missing. */
  right(row: Counted): boolean {
    if (row.reachedMs !== null) return true;
    const { checkedMs, tradesLost } = this.store.told(row);
    if (checkedMs < this.now - 65_000) return false;
    const crossed = this.crossings(row).at(-1)?.at ?? -1;
    if (!tradesLost) return crossed < 0;
    // When the bad one was cannot be told, but that it came no later than the next one.
    const tape = this.tapes.get(row.coin_type)!;
    const bad = tape.findLast(({ checkpoint }, index) => this.bad.has(checkpoint) && (tape[index + 1]?.at ?? Infinity) >= row.armedMs);
    const cutMs = this.cut > 1 ? this.times[this.cut - 1]! : -1;
    return (bad !== undefined || cutMs >= row.armedMs) && crossed <= Math.max(bad?.at ?? -1, cutMs);
  }

  /** Ticks until every alert is right. */
  async ticks(label: string, most: number, tickMs: number): Promise<number> {
    for (let ticks = 0; ; ticks += 1) {
      if (this.store.rows.every((row) => this.right(row))) return ticks;
      for (const row of this.store.rows) if (ticks === most) assert.ok(this.right(row), `${label}: ${JSON.stringify([row, this.store.coins.get(row.coin_type), this.crossings(row)[0]])}`);
      this.times[this.checkpoint += 1] = this.now += tickMs;
      for (const watch of this.watches) { await watch.tick(new AbortController().signal); await watch.settled(); }
      this.compare(label);
    }
  }

  async end(label: string) {
    this.troubled = false;
    this.late.splice(0).forEach((go) => go());
    await turn(3);
    await Promise.all(this.pending.splice(0));
    // Every coin trades once more. Until then nothing is known of one whose newest trade cannot be read.
    for (const coin of COINS) this.tapes.get(coin)!.push({ checkpoint: this.times.push(this.now += 1) - 1, at: this.now, price: 3, cents: 2 });
    this.checkpoint = this.times.length - 1;
    const ticks = await this.ticks(label, TICKS_TO_CATCH_UP, 5_000);
    const lost = this.store.rows.filter((row) => row.reachedMs === null && this.store.told(row).tradesLost).length;
    // Then those that could not be read can be. They are asked for once an hour at least.
    this.bad.clear();
    this.times[this.checkpoint += 1] = this.now += 3_600_000;
    await this.ticks(`${label}, healed`, TICKS_TO_CATCH_UP, 5_000);
    const found = this.store.rows.filter(({ reachedMs }) => reachedMs !== null);
    return { ticks, found: found.length, unsure: found.filter(({ tradesLost }) => tradesLost).length, lost };
  }
}

/** Until all that can go on now has. */
const turn = async (rounds = 25) => { for (let count = 0; count < rounds; count += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

test(`in ${HISTORIES} histories made at random, an alert only ever says what the whole chain says`, async () => {
  let [found, unsure, lost, refused, most] = [0, 0, 0, 0, 0];
  for (const seed of Array(HISTORIES).keys()) {
    const history = new History(seed);
    for (let step = 1; step <= STEPS; step += 1) await history.step(`seed ${seed}, step ${step}`);
    const end = await history.end(`seed ${seed}, end`);
    found += end.found;
    unsure += end.unsure;
    lost += end.lost;
    most = Math.max(most, end.ticks);
    refused += history.store.refused;
  }
  const seen = `${found} crossings, ${unsure} of them maybe earlier, ${refused} late saves, ${lost} alerts that wait and may have missed trades, ${most} ticks at most`;
  assert.ok(found > 5 * HISTORIES && refused > HISTORIES / 5 && lost > HISTORIES / 5 && unsure < found / 2, seen);
});

/** Many coins with alerts, on a chain where time goes on by a tick at a time and everything answers at once. */
class Market {
  readonly limits: Partial<WatchLimits>;
  readonly coins: readonly string[];
  readonly tapes: Map<string, Trade[]>;
  readonly times = [0, 1_000_000];
  readonly store = new Store<Row>();
  /** What was asked for in the last tick: pages of trades by coin, in order, and lookups. */
  reads: string[] = [];
  lookups: string[] = [];
  /** Coins whose trades cannot be read, those whose lookup does not end, and whether any is listed. */
  readonly failing = new Set<string>();
  readonly slow = new Set<string>();
  /** The checkpoints of trades that cannot be read. */
  readonly bad = new Set<number>();
  listed = true;
  /** Whether the replica says which coins traded. */
  replicaKnows = true;
  /** Checkpoints that the engines are behind which answer next. Then they are up to date. */
  lags: number[] = [];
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
      waitingCoins: this.store.waitingCoins,
      coinState: async (coin) => this.store.state(coin),
      coinOf: async (coin) => {
        this.lookups.push(coin);
        if (this.slow.has(coin)) await new Promise<never>(() => {});
        return this.listed ? coinRow(coin) : null;
      },
      replica: () => ({ read: async (sql: string, values: [unknown, number[]]) => ({ rows: this.replicaKnows ? replicaRows(this.times, this.tapes, this.times.length - 1, sql, values) : [] }) }) as unknown as ReadableDatabase,
      market: () => ({
        origin: "https://infra.test", now: () => this.now, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
        fetch: async (input) => {
          const url = new URL(String(input));
          const coin = this.coins.find((type) => decodeURIComponent(url.pathname).includes(type))!;
          this.reads.push(coin);
          const applied = this.times.length - 1 - (this.lags.shift() ?? 0);
          return this.failing.has(coin) ? down() : pageOf(this.tapes.get(coin)!, url.searchParams, { applied, at: this.times[applied]!, now: this.now, cut: 1, bad: this.bad });
        },
      }),
      save: async (turn) => this.store.save(turn),
      drop: async (coin) => { this.store.drop(coin); },
      limits: this.limits,
      now: () => this.now,
    });
  }

  get now() { return this.times.at(-1)!; }

  /** An alert that waits for a price of 5, or another, or more. */
  alert(coin_type: string, price = 5): void {
    this.store.put({ alertId: String(this.store.rows.length), coin_type, unit: "price_quote", direction: "above", level: written(price, 6), coin_count: "1", armedMs: this.now });
  }

  /** When an alert was reached, and whether its owner is told that it may have missed something. */
  told = (index: number) => { const row = this.store.rows[index]!; return [row.reachedMs, this.store.told(row).tradesLost] as const; };
  reached = (index: number) => this.store.rows[index]!.reachedMs;
  /** Seconds that are still to be read of a coin, but for what cannot be. */
  behind = (index = 0) => (this.now - this.store.told(this.store.rows[index]!).checkedMs) / 1_000;

  /** Some trades, each a millisecond after the one before unless they all come in one. */
  trade(coin: string, price = 1, count = 1, apartMs = 1): void {
    for (let index = 0; index < count; index += 1) this.tapes.get(coin)!.push({ checkpoint: this.times.push(this.now + apartMs) - 1, at: this.now, price, cents: null });
  }

  /** The next trade of a coin cannot be read. */
  badTrade(coin: string, price = 1): void {
    this.trade(coin, price);
    this.bad.add(this.times.length - 1);
  }

  async tick(tickMs = 5_000): Promise<number> {
    this.times.push(this.now + tickMs);
    [this.reads, this.lookups] = [[], []];
    const { waitedMs } = await this.watch.tick(new AbortController().signal);
    await (this.slow.size ? turn() : this.watch.settled());
    return waitedMs;
  }

  /** Ticks until something is so, or as many as asked for. */
  async ticksUntil(so: () => boolean, most: number): Promise<number> {
    let count = 0;
    for (; count < most && !so(); count += 1) await this.tick();
    return count;
  }
}

test("a coin that traded is read at the next tick, a quiet one once a minute", async () => {
  const market = new Market(120);
  market.trade(market.coins[5]!);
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

test("a coin that another process went on with gets its next turn at once, and one that no alert waits on is left", async () => {
  const market = new Market(1);
  const coin = market.coins[0]!;
  market.replicaKnows = false;
  await market.tick();
  const { save } = market.store;
  market.store.save = (turn) => { market.store.save = save; const { readMs, unread } = turn.state; market.store.coins.set(coin, { readMs, unread, turnNo: market.store.number() }); return save.call(market.store, turn); };
  market.trade(coin, 5);
  await market.tick(60_000);
  assert.notEqual(market.reached(0), null, "what was found counts all the same");
  market.alert(coin);
  await market.tick();
  assert.equal(market.reads.length, 1);
  // One that is set while a turn is saved was not held against the trades of that turn.
  market.store.save = (turn) => { market.store.save = save; market.store.put({ ...market.store.rows[1]!, alertId: "late", armedMs: market.now - 1_000 }); return save.call(market.store, turn); };
  await market.tick(60_000);
  await market.tick();
  assert.equal(market.reads.length, 1);
  market.store.rows = [];
  await market.tick(60_000);
  assert.deepEqual([market.reads.length, market.store.coins.size], [0, 0]);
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
const TIGHT = { coinsAtOnce: 1, pagesATick: 11, pagesATurn: 5, firstPage: 2, page: 10 } as const;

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
  const waits = () => market.store.rows.some(({ coin_type, reachedMs }) => healthy.includes(coin_type) && reachedMs === null);
  let count = 0;
  // Without the replica's word it is a quiet coin's minute, and then one turn of each of the 24 coins, two a tick.
  for (; count < 24 && waits(); count += 1) await go();
  assert.ok(count < 24, "a healthy coin did not get its turn");
});

test("more trades than a turn can read are read on, also after a restart, and newer alerts do not wait for them", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  market.trade(coin, 5);
  const crossed = market.now;
  market.trade(coin, 1, 1_000);
  await market.tick();
  assert.ok(market.reads.length <= TIGHT.pagesATick && market.behind() > 5);
  assert.deepEqual(market.told(0), [null, false], "it is late, and nothing is missed");
  market.alert(coin, 3);
  market.trade(coin, 3);
  const newer = market.now;
  await market.tick();
  assert.deepEqual([market.told(0), market.told(1)], [[null, false], [newer, false]]);
  const ticks = await market.ticksUntil(() => { market.watch = market.start(); return market.reached(0) !== null; }, 30);
  assert.ok(ticks < 15, `${ticks} ticks`);
  assert.deepEqual(market.told(0), [crossed, false]);
});

test("an alert that is reached while older trades are still to be read says that it may have been earlier", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  market.trade(coin, 5);
  market.trade(coin, 1, 1_000);
  market.trade(coin, 5);
  const crossed = market.now;
  await market.tick();
  assert.deepEqual(market.told(0), [crossed, true]);
});

test("more trades in one millisecond than a turn can read are read over several", async () => {
  const market = new Market(1);
  const coin = market.coins[0]!;
  market.trade(coin, 5);
  const crossed = market.now;
  market.trade(coin, 1, 9_000, 0);
  await market.tick();
  market.watch = market.start();
  assert.ok(await market.ticksUntil(() => market.reached(0) !== null, 5) <= 1);
  assert.deepEqual(market.told(0), [crossed, false]);
});

test("a trade that cannot be read holds nothing up, and the alerts that need it say so until it can be", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  // A crossing that can be read, one trade that cannot, and one more. No engine gives what comes before it either.
  market.trade(coin, 5);
  const crossed = market.now;
  market.badTrade(coin);
  market.trade(coin);
  market.times.push(market.now + 1);
  market.alert(coin);
  await market.tick();
  assert.deepEqual([market.told(0), market.told(1)], [[null, true], [null, false]]);
  assert.equal(market.behind(), 0, "it goes on");
  market.trade(coin);
  await market.tick();
  assert.equal(market.reads.length, 1, "it is not asked for all the time");
  // It fails for long: it is asked for ever less often, once an hour at least.
  let asked = 0;
  for (let minutes = 0; minutes < 600; minutes += 1) { await market.tick(60_000); asked += market.reads.length - 1; }
  assert.ok(asked >= 10 && asked <= 25, `${asked} times`);
  assert.deepEqual([market.told(0), market.told(1)], [[null, true], [null, false]]);
  market.bad.clear();
  await market.tick(3_600_000);
  assert.deepEqual([market.told(0), market.told(1)], [[crossed, false], [null, false]]);
});

test("a trade that cannot be read leaves no doubt about a crossing from before it, and each one is asked for soon after another was read", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  market.trade(coin, 5);
  const crossed = market.now;
  market.badTrade(coin);
  market.badTrade(coin);
  market.trade(coin);
  await market.tick();
  market.badTrade(coin);
  market.trade(coin);
  for (let hours = 0; hours < 20; hours += 1) await market.tick(3_600_000);
  const [first, second] = market.bad;
  market.bad.delete(second!);
  await market.tick(3_600_000);
  market.bad.delete(first!);
  assert.ok(await market.ticksUntil(() => market.reached(0) !== null, 10) <= 2);
  assert.equal(market.bad.size, 1);
  assert.deepEqual(market.told(0), [crossed, false]);
});

test("what was much to read is not read again", async () => {
  const market = new Market(1, TIGHT);
  market.trade(market.coins[0]!, 1, 15);
  await market.tick();
  assert.equal(market.behind(), 0);
});

test("an engine that gives nothing for a while costs no alert anything", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  market.trade(coin, 5);
  const crossed = market.now;
  market.trade(coin, 1, 30);
  market.failing.add(coin);
  market.replicaKnows = false;
  for (let count = 0; count < 100; count += 1) await market.tick();
  assert.deepEqual(market.told(0), [null, false]);
  assert.ok(market.behind() > 499);
  market.failing.clear();
  await market.tick();
  assert.deepEqual(market.told(0), [crossed, false]);
});

test("while the newest trade cannot be read the coin is not up to date, and the next trade tells which one it was", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  market.badTrade(coin);
  for (let count = 0; count < 100; count += 1) await market.tick();
  assert.deepEqual([market.told(0), market.behind() > 499], [[null, false], true]);
  market.trade(coin);
  await market.tick();
  assert.deepEqual([market.told(0), market.behind()], [[null, true], 0]);
});

test("many trades that cannot be read are kept as a few stretches, and none is forgotten", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  market.trade(coin, 5);
  const crossed = market.now;
  for (let count = 0; count < 3 * PRICE_ALERT_LIMITS.unread; count += 1) { market.badTrade(coin); market.trade(coin); await market.tick(); }
  assert.equal(market.store.coins.get(coin)!.unread.length, PRICE_ALERT_LIMITS.unread);
  assert.deepEqual(market.told(0), [null, true]);
  market.bad.clear();
  await market.tick(3_600_000);
  assert.ok(await market.ticksUntil(() => market.reached(0) !== null, 10) < 10);
  assert.deepEqual(market.told(0), [crossed, false]);
});

test("stretches that become one keep the earliest time that any of them needs", async () => {
  // As Astra found it: an alert that was set earlier than the first, and is stored only after a stretch was written down.
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  const armedMs = market.now;
  market.times.push(market.now + 250);
  market.trade(coin, 5);
  const crossed = market.now;
  market.store.rows = [];
  market.times.push(market.now + 750);
  market.alert(coin, 9);
  market.store.coins.set(coin, { readMs: market.now, turnNo: "x", unread: [] });
  for (let count = 0; count < 12; count += 1) {
    market.badTrade(coin);
    market.trade(coin);
    await market.tick();
    if (!count) market.store.put({ alertId: "late", coin_type: coin, unit: "price_quote", direction: "above", level: written(5, 6), coin_count: "1", armedMs });
  }
  assert.deepEqual(market.told(1), [null, true]);
  market.bad.clear();
  market.watch = market.start();
  await market.tick(3_600_000);
  await market.ticksUntil(() => market.reached(1) !== null, 10);
  assert.deepEqual(market.told(1), [crossed, false]);
});

test("two stretches that become one cover all of both, and keep the oldest place that failed", () => {
  const stretch = (before: number, fromMs: number, toMs: number, failed: number | null = null): Unread => ({ before: `${before}:0:0:0`, fromMs, toMs, failed: failed === null ? null : `${failed}:0:0:0`, tries: 0, askMs: 0 });
  const newest = stretch(30, 200, 300);
  const merged = (...some: Unread[]) => needed([newest, ...some], 0, 2);
  assert.deepEqual(merged(stretch(10, 50, 100), stretch(20, 80, 200)), [stretch(20, 50, 200), newest]);
  assert.deepEqual(merged(stretch(20, 20, 200, 20), stretch(10, 50, 100)), [stretch(20, 20, 200, 20), newest], "in any order, and when the later one reaches further back");
  assert.deepEqual(merged(stretch(10, 50, 250, 9), stretch(20, 80, 200, 20)), [stretch(20, 50, 250, 9), newest], "when it is not known how late the older one ends");
  assert.deepEqual(needed([stretch(10, 50, 100), stretch(20, 80, 200)], 100, 2), [stretch(20, 100, 200)], "nothing from before the first alert");
});

test("a place that failed is forgotten once it was read, and not before", async () => {
  const market = new Market(1, TIGHT);
  const coin = market.coins[0]!;
  const fromMs = market.now;
  market.trade(coin, 1, 200);
  const [old, late] = [market.tapes.get(coin)!.at(-150)!, market.tapes.get(coin)!.at(-20)!];
  const stretch = (failed: number, tries: number) => { market.store.coins.set(coin, { readMs: market.now, turnNo: "x", unread: [{ before: `${late.checkpoint + 1}:0:0:0`, fromMs, toMs: late.at + 2, failed: `${failed}:0:0:0`, tries, askMs: 0 }] }); };
  const failed = () => { const [first] = market.store.coins.get(coin)!.unread; return first?.failed ?? null; };
  stretch(old.checkpoint, 0);
  market.bad.add(late.checkpoint);
  await market.tick();
  assert.equal(failed(), `${old.checkpoint}:0:0:0`, "another place that fails before it is reached changes nothing");
  market.bad.clear();
  stretch(late.checkpoint + 1, 1);
  market.watch = market.start();
  await market.tick();
  assert.deepEqual([failed(), market.told(0)], [null, [null, false]]);
  assert.ok(market.behind() > 0, "though more is still to be read");
});

test("what is found with an engine that is ahead of the one before may have come later than another", async () => {
  const market = new Market(1);
  const coin = market.coins[0]!;
  const fromMs = market.now;
  market.trade(coin, 1, 8);
  market.trade(coin, 5);
  const crossed = market.now;
  market.store.coins.set(coin, { readMs: crossed + 1, turnNo: "x", unread: [{ before: `${market.times.length}:0:0:0`, fromMs, toMs: crossed + 1, failed: null, tries: 0, askMs: 0 }] });
  market.lags = [5];
  await market.tick();
  assert.deepEqual(market.told(0), [crossed, true]);
});

test("an alert says that it may have missed a trade until that one was read, also when much more is still to be read", async () => {
  const market = new Market(1, { ...TIGHT, unread: 1 });
  const coin = market.coins[0]!;
  market.badTrade(coin, 5);
  const crossed = market.now;
  market.trade(coin);
  await market.tick();
  market.trade(coin, 1, 1_000);
  let ticks = 0;
  for (; ticks < 100; ticks += 1) { await market.tick(); assert.deepEqual(market.told(0), [null, true]); }
  market.bad.clear();
  await market.tick(3_600_000);
  assert.deepEqual(market.told(0), [crossed, false]);
});

test("a coin with much to catch up with does, however many others trade all the time", async () => {
  // A tenth of the API's coins and pages. The others alone have more pages to read in each tick than there are.
  const market = new Market(30, { pagesATick: 40, pagesATurn: 5, firstPage: 2, page: 20 });
  const [busy, ...others] = market.coins as [string, ...string[]];
  const go = async () => { market.trade(busy, 1, 22); others.forEach((coin) => { market.trade(coin, 1, 3); }); return market.tick(); };
  market.trade(busy, 5);
  const crossed = market.now;
  market.trade(busy, 1, 12 * 22);
  for (let count = 0; count < 12; count += 1) others.forEach((coin) => { market.trade(coin); });
  let ticks = 0;
  let most = 0;
  for (; ticks < 40 && market.reached(0) === null; ticks += 1) most = Math.max(most, await go());
  assert.ok(ticks <= 8, `${ticks} ticks`);
  assert.deepEqual(market.told(0), [crossed, false]);
  for (let count = 0; count < 20; count += 1) most = Math.max(most, await go());
  assert.ok(most <= 25_000, `one waited ${most} ms`);
});

test("a level in another coin than the one it trades in now is held against nothing", async () => {
  const market = new Market(1);
  const coin = market.coins[0]!;
  market.store.rows[0] = { ...market.store.rows[0]!, quoteType: `0x${"2".repeat(64)}::other::OTHER` };
  market.trade(coin, 5);
  await market.tick();
  assert.deepEqual([market.reached(0), market.reads.length], [null, 0]);
  market.alert(coin);
  market.trade(coin, 5);
  await market.tick();
  assert.deepEqual([market.reached(0), market.reached(1)], [null, market.tapes.get(coin)!.at(-1)!.at]);
});

test("a coin that trades all the time is kept up with, and caught up with after a stop", async () => {
  // A tenth of the pages that the API reads, each a tenth as large. In each tick come more trades than one turn can read.
  const market = new Market(1, { pagesATick: 40, pagesATurn: 5, firstPage: 2, page: 20 });
  const coin = market.coins[0]!;
  const go = async () => { market.trade(coin, 1, 150); await market.tick(); };
  for (let count = 0; count < 5; count += 1) { await go(); assert.equal(market.behind(), 0); }
  // A stop of 40 ticks. What comes meanwhile takes a fourth of the pages.
  market.trade(coin, 5);
  const crossed = market.now;
  market.trade(coin, 1, 40 * 150);
  let ticks = 0;
  for (; ticks < 40 && market.reached(0) === null; ticks += 1) await go();
  assert.ok(ticks > 5 && ticks <= 15, `${ticks} ticks`);
  assert.deepEqual(market.told(0), [crossed, false]);
});

test("a coin that waits long for its turn is told", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const market = new Market(40, TIGHT);
  const waited = [];
  // Each has more than one turn reads, so all are due all the time, and two get a turn in one tick.
  for (let count = 0; count < 21; count += 1) {
    market.coins.forEach((coin) => { market.trade(coin, 1, 60); });
    waited.push(await market.tick());
  }
  // 40 times 60 milliseconds go by with the trades.
  assert.deepEqual([waited[0], waited[1], waited.at(-1)], [0, 7_400, 20 * 7_400]);
  assert.equal(warned.mock.callCount(), waited.filter((waitedMs) => waitedMs > 60_000).length);
  assert.deepEqual(JSON.parse(String(warned.mock.calls.at(-1)!.arguments[0])), { level: "warn", metric: "social.price_alert_watch", message: "Price alerts are checked late: more coins wait than one process keeps up with.", outcome: "late", waitedMs: 20 * 7_400, due: 40 });
  const resumed = new Market(1);
  assert.equal(await resumed.tick(600_000), 540_000, "also when nothing watched for a while");
});

test("the limits leave a turn room to close in on a trade that cannot be read", () => {
  const { pagesATick, pagesATurn, page, coinsAtOnce } = PRICE_ALERT_LIMITS;
  // Pages are cut to a fifth after each failure, and up to four of a size can be read before the next one.
  let worst = 0;
  for (let size = page; size >= 1; size = Math.floor(size / 5)) worst += size === page ? 1 : 5;
  assert.ok(worst <= pagesATurn && coinsAtOnce * pagesATurn <= pagesATick, `${worst} pages`);
});
