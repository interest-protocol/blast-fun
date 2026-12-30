import assert from "node:assert/strict";
import test from "node:test";

import type { ChartCandle, ChartCandlePage } from "./chart-model.ts";
import { addOlder, addSecond, followLive, missingSeconds, olderRequest, secondRequest, wholePage, type HeldSeconds, type OlderPage } from "./older-seconds.ts";

const LIMIT = 40;
const TRADES = 160;

/** The same numbers for a seed every time (mulberry32). */
function dice(seed: number) {
  let state = seed;
  const random = () => {
    state = state + 0x6d2b79f5 | 0;
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
    return ((mixed ^ mixed >>> 14) >>> 0) / 4_294_967_296;
  };
  return { chance: (part: number) => random() < part, upTo: (most: number) => Math.floor(random() * (most + 1)) };
}

/** One coin's trades, a live page that rolls on, drops and corrects itself, and reads that answer whenever they like. */
class History {
  readonly #dice;
  readonly #trades: { at: number; price: string }[];
  #first: number;
  #last: number;
  /** Reads on their way, with what the server knew when each was asked for. */
  #waiting: { corrections: number; place: (now: HeldSeconds) => HeldSeconds | null }[] = [];
  #corrections = 0;
  held: HeldSeconds;

  constructor(seed: number) {
    this.#dice = dice(seed);
    const { chance, upTo } = this.#dice;
    let clock = 60_000;
    this.#trades = Array.from({ length: TRADES }, () => ({ at: clock += chance(0.5) ? upTo(400) : upTo(4_000), price: String(1 + upTo(98)) }));
    this.#first = upTo(30);
    this.#last = this.#first + 5 + upTo(20);
    this.held = followLive(undefined, this.#live());
  }

  get over() { return this.#last >= TRADES - 1; }

  #second(index: number) { return Math.floor(this.#trades[index]!.at / 1_000) * 1_000; }

  #cut() { return this.#first > 0 && this.#second(this.#first - 1) === this.#second(this.#first); }

  /** The candles of the trades from `first` to the newest, as a full reload draws them. */
  drawn(first = 0): ChartCandle[] {
    const prices = Map.groupBy(this.#trades.slice(first, this.#last + 1), ({ at }) => Math.floor(at / 1_000) * 1_000);
    return [...prices].map(([bucketStart, trades]) => {
      const paid = trades.map(({ price }) => Number(price));
      return { bucketStart, open: trades[0]!.price, high: String(Math.max(...paid)), low: String(Math.min(...paid)), close: trades.at(-1)!.price, volumeQuote: BigInt(trades.length), trades: trades.length };
    });
  }

  #live() {
    const [head, ...rest] = this.drawn(this.#first);
    return { candles: [this.#cut() ? { ...head!, volumeQuote: 0n, trades: 0, unseen: true as const } : head!, ...rest], truncated: this.#first > 0 };
  }

  #answer(to: number, limit: number, through = this.#trades[this.#last]!.at): OlderPage {
    return { candles: this.drawn().filter(({ bucketStart }) => bucketStart < to).slice(-limit), through };
  }

  #trade() {
    const { chance, upTo } = this.#dice;
    this.#last = Math.min(TRADES - 1, this.#last + 1 + upTo(3));
    while (this.#last - this.#first > 30 || (this.#cut() && this.#first < this.#last && chance(0.2))) this.#first += 1;
  }

  /** The next page starts anywhere from inside the last one to past it. */
  #drop() {
    const { upTo } = this.#dice;
    this.#last = Math.min(TRADES - 1, this.#last + upTo(6));
    this.#first = Math.max(this.#first, this.#last - upTo(12));
  }

  /** Live reads its first second again, whole, and not always with the price it had. */
  #correct() {
    if (!this.#cut()) return;
    while (this.#cut()) this.#first -= 1;
    if (this.#dice.chance(0.5)) return;
    this.#corrections += 1;
    const second = this.#second(this.#first);
    for (const trade of this.#trades) if (Math.floor(trade.at / 1_000) * 1_000 === second) trade.price = String(100 + this.#corrections);
  }

  #ask() {
    const corrections = this.#corrections;
    const [missing] = missingSeconds(this.held);
    if (missing !== undefined && this.#dice.chance(0.7)) {
      const { to, limit } = secondRequest(missing);
      const page = this.#answer(to, limit);
      this.#waiting.push({ corrections, place: (now) => addSecond(now, missing, page) });
      return;
    }
    const older = olderRequest(this.held, 1);
    if (!older) return;
    const page = this.#answer(older.to, LIMIT);
    this.#waiting.push({ corrections, place: (now) => addOlder(now, { to: older.to, limit: LIMIT }, page) });
  }

  #hear() {
    const [read] = this.#waiting.splice(this.#dice.upTo(this.#waiting.length - 1), 1);
    this.held = read?.place(this.held) ?? this.held;
  }

  step() {
    const { chance } = this.#dice;
    if (chance(0.4)) this.#trade();
    else if (chance(0.25)) this.#drop();
    else if (chance(0.2)) this.#correct();
    else if (chance(0.5)) this.#ask();
    else if (this.#waiting.length) this.#hear();
    // Left out: a second Live corrected and then lost again, with an answer from before that still on its way.
    if (this.#cut()) this.#waiting = this.#waiting.filter(({ corrections }) => corrections === this.#corrections);
    this.held = followLive(this.held, this.#live());
  }

  /** Every second still missing is read, some time after the last trade. */
  settle() {
    for (const second of missingSeconds(this.held)) {
      const { to, limit } = secondRequest(second);
      this.held = addSecond(this.held, second, this.#answer(to, limit, Infinity)) ?? this.held;
    }
  }
}

/** Each second once and in order, whole as a reload has it, or with its last price alone. */
function sameAsReload(history: History, name: string) {
  const shown = wholePage({ candles: history.held.live, truncated: true } as unknown as ChartCandlePage, history.held).candles;
  const reload = history.drawn().filter(({ bucketStart }) => bucketStart >= shown[0]!.bucketStart);
  assert.deepEqual(shown.map(({ bucketStart }) => bucketStart), reload.map(({ bucketStart }) => bucketStart), name);
  assert.deepEqual(shown, reload.map((candle, index) => shown[index]!.unseen ? { ...shown[index]!, close: candle.close } : candle), name);
}

test("whatever is lost, late, corrected or traded meanwhile, a chart shows what a full reload would", () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const history = new History(seed);
    for (let step = 0; !history.over; step += 1) {
      history.step();
      sameAsReload(history, `history ${seed}, step ${step}`);
    }
    history.settle();
    sameAsReload(history, `history ${seed}, settled`);
    assert.deepEqual(missingSeconds(history.held), [], `history ${seed}: every lost second was read again`);
  }
});
