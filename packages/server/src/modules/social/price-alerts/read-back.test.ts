import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { readBack, TradesArchived, TradesUnavailable, TradesUnclear, type Place } from "./read-back.ts";

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const down = () => Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });

type Pages = (before: number, limit: number, request: number) => Readonly<{ of: readonly number[]; cut?: number; applied?: number }> | null;

/** Reads one coin whose trades are one a checkpoint at ten times its number, 1 to 100. The engine is at 1,000. */
async function back({ pages, start = null, backTo = 0, first = 10, max = 10, budget = 20, headers = [] }: Readonly<{
  /** What the engine answers to each request: which checkpoints, from when on it has all, how far it is, or nothing. */
  pages: Pages;
  start?: Place | null; backTo?: number; first?: number; max?: number; budget?: number;
  /** The checkpoints that the replica has, null when it does not answer. */
  headers?: readonly Readonly<{ checkpoint: number; ms: number }>[] | null;
}>) {
  const asked: (readonly [before: number, limit: number])[] = [];
  const read: number[] = [];
  let left = budget;
  const answer = await readBack({
    source: { coinType: `0x${"a".repeat(64)}::coin::COIN` }, start, backTo, limits: { first, max },
    onTrades: (trades) => { read.push(...trades.map(({ timestampMs }) => timestampMs / 10)); }, more: () => (left -= 1) >= 0,
  }, {
    origin: "https://infra.test", now: () => 1_000, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
    fetch: async (input) => {
      const { searchParams } = new URL(String(input));
      const [before, limit] = [Number((searchParams.get("before") ?? "101:0:0:0").split(":")[0]), Number(searchParams.get("limit"))];
      asked.push([before, limit]);
      const page = pages(before, limit, asked.length);
      return page === null ? down() : Response.json({
        ...(page.cut ? { archived_before: `${page.cut}:0:0:0` } : {}),
        trades: page.of.map((number) => ({
          cursor: `${number}:0:0:0`, checkpoint: number, timestamp_ms: 10 * number, digest: "1".repeat(44), pool_key: `bluefin:0x${"c".repeat(64)}`, venue: "bluefin", trader: null, side: "buy", kind: "swap",
          quote: QUOTE, quote_amount: "7", meme_amount: "1", price: "1", market_cap: null, inputs: null, labels: [], usd: null, volume_usd: null,
          venue_swap: { amount_in: "1", amount_out: "1", ref_amount: null, before_sqrt_price: "1", after_sqrt_price: "1", a_to_b: true },
        })),
        provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: page.applied ?? 1_000, timestamp_ms: 10_000, observed_ms: 10_000, lag_ms: 0 },
      });
    },
  }, () => ({ read: async (_: string, [least]: [number]) => {
    if (!headers) throw new Error("no replica");
    return { rows: headers.filter(({ checkpoint }) => checkpoint >= least).slice(0, 1).map(({ ms }) => ({ timestamp_ms: String(ms) })) };
  } }) as unknown as ReadableDatabase);
  return { ...answer, read, asked };
}

/** Every trade there is, some at a time. */
const every = (before: number, limit: number) => ({ of: Array.from({ length: Math.min(limit, before - 1) }, (_, index) => before - 1 - index) });
/** The same, but for some that no page can have. */
const without = (...bad: readonly number[]): Pages => (before, limit) => { const page = every(before, limit); return page.of.some((number) => bad.includes(number)) ? null : page; };
const ALL = Array.from({ length: 100 }, (_, index) => index + 1);
const place = (number: number, toMs = 10 * number + 1): Place => ({ before: `${number}:0:0:0`, toMs });

test("it goes back as far as it should, to the millisecond", async () => {
  const newest = await back({ pages: every, backTo: 911 });
  assert.deepEqual([newest.rest, newest.throughMs, newest.count, newest.asked, newest.error], [null, 10_000, 10, [[101, 10]], undefined]);
  // More trades of the oldest one's millisecond may be on the next page.
  assert.deepEqual((await back({ pages: every, backTo: 910 })).asked, [[101, 10], [91, 10]]);
  const all = await back({ pages: every, first: 40, max: 200 });
  assert.deepEqual([all.rest, all.read], [null, ALL.toReversed()], "there is nothing before the first trade");
});

test("what it did not get to is the rest, from which another read goes on", async () => {
  const some = await back({ pages: every, budget: 3 });
  assert.deepEqual([some.rest, some.error], [place(71), undefined]);
  const others = await back({ pages: every, start: some.rest });
  assert.deepEqual([some.read.concat(others.read), others.rest], [ALL.toReversed(), null]);
  assert.deepEqual((await back({ pages: every, start: place(50), budget: 0 })).rest, place(50));
});

test("a page that comes twice is not taken for the next one", async () => {
  const twice = await back({ pages: (_, limit) => every(101, limit) });
  assert.deepEqual([twice.rest, twice.error instanceof TradesUnclear], [place(91), true]);
  // Nor is one that begins with the last trade again, or with one from later than its place.
  assert.ok((await back({ pages: (before, limit) => every(Math.min(before + 1, 101), limit) })).error instanceof TradesUnclear);
  assert.ok((await back({ pages: every, start: place(50, 490) })).error instanceof TradesUnclear);
});

test("a page that cannot be read is asked for in smaller parts, up to the trade that is at fault", async () => {
  const { asked, read, rest, error } = await back({ pages: without(57), first: 25, max: 25, budget: 30 });
  assert.equal(read.at(-1), 58);
  assert.deepEqual([rest, error instanceof TradesUnavailable], [place(58), true]);
  assert.deepEqual(asked.map(([, limit]) => limit), [25, 25, 5, 5, 5, 5, 1, 1, 1, 1]);
  assert.equal((await back({ pages: without(57), backTo: 581 })).error, undefined, "one from before that time is not asked for");
});

test("while no engine answers, nothing is said about any trade", async () => {
  const none = await back({ pages: () => null });
  assert.deepEqual([none.rest, none.throughMs, none.count, none.error instanceof TradesUnavailable], [null, null, 0, true]);
  assert.deepEqual((await back({ pages: () => null, start: place(50) })).rest, place(50));
  const behind = await back({ pages: (before, limit) => ({ ...every(before, limit), applied: 49 }), start: place(50) });
  assert.deepEqual([behind.rest, behind.count, behind.error instanceof TradesUnavailable], [place(50), 0, true], "one that has not got that far");
});

test("where an archive ends is taken from the last checkpoint in it", async () => {
  // Trades before 95 were archived, and some of those are still there: they happened.
  const pages = (before: number) => ({ of: [100, 99, 98, 97, 96, 95, 93, 91].filter((number) => number < before), cut: 95 });
  const plan = { pages, headers: [{ checkpoint: 94, ms: 940 }] };
  const exact = await back({ ...plan, backTo: 940 });
  assert.deepEqual([exact.read.at(-1), exact.rest, exact.throughMs, exact.error instanceof TradesArchived], [91, place(95, 941), 10_000, true]);
  const again = await back({ ...plan, start: exact.rest, backTo: 940 });
  assert.deepEqual([again.read, again.rest], [[93, 91], exact.rest], "it stays so when it is asked for again");
  const spared = await back({ ...plan, backTo: 941 });
  assert.deepEqual([spared.rest, spared.error], [null, undefined], "one from the next millisecond on needs none of them");
  assert.deepEqual((await back({ pages, backTo: 940, headers: [{ checkpoint: 200, ms: 945 }] })).rest, place(95, 946), "the last one came no later than that");
  assert.deepEqual((await back({ pages, backTo: 940 })).rest, place(95), "nor than the first that is left");
  const unknown = await back({ ...plan, backTo: 940, headers: null });
  assert.deepEqual([unknown.throughMs, unknown.error instanceof Error], [null, true], "nothing is settled while that cannot be asked");
});
