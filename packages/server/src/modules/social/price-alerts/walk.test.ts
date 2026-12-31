import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { EngineBehind, TRADE_TRIES, TradesUnavailable, TradesUnclear, Walk, type Mark } from "./walk.ts";

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const down = () => Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });

type Pages = (before: number, limit: number, request: number) => Readonly<{ of: readonly number[]; cut?: number; applied?: number }> | null;

/** Walks over one coin whose trades are one a checkpoint at ten times its number, 1 to 100. The engine is at 1,000. */
async function walk({ pages, end = null, backTo = 0, first = 10, max = 10, budget = 20, turns = 1, headers = [], listed = [] }: Readonly<{
  /** What the engine answers to each request: which checkpoints, from when on it has all, how far it is, or nothing. */
  pages: Pages;
  /** Pages in one turn, and turns. */
  budget?: number; turns?: number;
  end?: Mark | null; backTo?: number; first?: number; max?: number;
  /** The checkpoints that the replica has, and those it lists a trade in. */
  headers?: readonly Mark[]; listed?: readonly number[];
}>) {
  const asked: (readonly [before: number, limit: number])[] = [];
  const read: number[] = [];
  const missing: (readonly [number, number])[] = [];
  const way = new Walk({
    coinType: "coin", source: { coinType: `0x${"a".repeat(64)}::coin::COIN` }, end, backTo, limits: { first, max },
    onTrades: (trades) => { read.push(...trades.map(({ timestampMs }) => timestampMs / 10)); }, onMissing: (from, through) => { missing.push([from, through]); },
  }, {
    origin: "https://infra.test", now: () => 1_000, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
    fetch: async (input) => {
      const { searchParams } = new URL(String(input));
      const [checkpoint, , event] = (searchParams.get("before") ?? "101:0:0:0").split(":").map(Number) as [number, number, number];
      // All that is asked for is the only event of its checkpoint, or the end of one.
      const [before, limit] = [event ? checkpoint + 1 : checkpoint, Number(searchParams.get("limit"))];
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
  }, () => ({ read: async (sql: string, [least, , before]: [number, null, string]) => {
    if (sql.includes("dex_swap_volume")) return { rows: listed.filter((number) => number < Number(before)).slice(-1).map((number) => ({ checkpoint: String(number), tx_slot: "0", event_slot: "0", timestamp_ms: String(10 * number) })) };
    return { rows: headers.filter(({ checkpoint }) => checkpoint >= least).slice(0, 1).map(({ checkpoint, ms }) => ({ checkpoint: String(checkpoint), timestamp_ms: String(ms) })) };
  } }) as unknown as ReadableDatabase);
  let error: unknown;
  for (let turn = 0; turn < turns && !way.done; turn += 1) {
    let left = budget;
    error = await way.go(() => (left -= 1) > 0).then(() => undefined, (failed: unknown) => failed);
  }
  const { from, through, done } = way;
  return { from, through, done, error, read, missing, asked };
}

/** Every trade there is, some at a time. */
const every = (before: number, limit: number) => ({ of: Array.from({ length: Math.min(limit, before - 1) }, (_, index) => before - 1 - index) });
/** The same, but for some that no page can have. */
const without = (...bad: readonly number[]): Pages => (before, limit) => { const page = every(before, limit); return page.of.some((number) => bad.includes(number)) ? null : page; };
const ALL = Array.from({ length: 100 }, (_, index) => index + 1);
const END = { checkpoint: 101, ms: 1_010 };

test("it goes back as far as it should, to the millisecond, and from an end", async () => {
  const newest = await walk({ pages: every, backTo: 911 });
  assert.deepEqual([newest.from, newest.through, newest.asked, newest.error], [911, 10_000, [[101, 10]], undefined]);
  // More trades of the oldest one's millisecond may be on the next page.
  assert.deepEqual((await walk({ pages: every, backTo: 910 })).asked, [[101, 10], [91, 10]]);
  const old = await walk({ pages: every, end: { checkpoint: 51, ms: 505 }, backTo: 450 });
  assert.deepEqual([old.from, old.through, old.read[0]], [411, 505, 50]);
  assert.deepEqual((await walk({ pages: every, first: 40, max: 200 })).from, 0, "there is nothing before the first trade");
});

test("it goes on over as many turns as it takes, and reads each trade once", async () => {
  const { read, done, error } = await walk({ pages: every, end: END, budget: 2, turns: 6 });
  assert.deepEqual([read, done, error], [ALL.toReversed(), true, undefined]);
  const { from, done: early } = await walk({ pages: every, end: END, budget: 2, turns: 1 });
  assert.deepEqual([from, early], [811, false]);
});

test("a page that comes twice is not taken for the next one", async () => {
  const { from, error } = await walk({ pages: (_, limit) => every(101, limit) });
  assert.deepEqual([from, error instanceof TradesUnclear], [911, true]);
  // Nor is one that begins with the last trade again.
  assert.ok((await walk({ pages: (before, limit) => every(Math.min(before + 1, 101), limit) })).error instanceof TradesUnclear);
});

test("a page that cannot be read is asked for in smaller parts, up to the trade that is at fault", async () => {
  const { asked, read, from, error, missing } = await walk({ pages: without(57), first: 25, max: 25, budget: 30 });
  assert.equal(read.at(-1), 58);
  assert.deepEqual([from, error instanceof TradesUnavailable, missing], [581, true, []]);
  assert.deepEqual(asked.map(([, limit]) => limit), [25, 25, 5, 5, 5, 5, 1, 1, 1, 1]);
});

test("after some turns it goes on without a trade that cannot be read, and says when that was", async () => {
  const plan = { end: END, listed: ALL, budget: 30 };
  assert.deepEqual((await walk({ ...plan, pages: without(57), turns: TRADE_TRIES - 1 })).missing, []);
  const one = await walk({ ...plan, pages: without(57), turns: TRADE_TRIES });
  assert.deepEqual([one.done, one.missing, one.read], [true, [[570, 570]], ALL.toReversed().filter((number) => number !== 57)]);
  // It waited for the first of them only.
  const some = await walk({ ...plan, pages: without(57, 56, 20), turns: TRADE_TRIES });
  assert.deepEqual([some.done, some.missing, some.read.length], [true, [[570, 570], [560, 560], [200, 200]], 97]);
  // One from before its alerts were set is named too, and changes nothing for them.
  const before = await walk({ ...plan, pages: without(57), backTo: 571, turns: TRADE_TRIES });
  assert.deepEqual([before.done, before.from, before.missing], [true, 571, [[570, 570]]]);
});

test("where the replica does not list the trade at fault, all that it may be is missing", async () => {
  const late = await walk({ pages: without(57), end: END, listed: ALL.filter((number) => number < 55), budget: 30, turns: 2 * TRADE_TRIES });
  assert.deepEqual([late.done, late.missing, late.read.at(-1)], [true, [[540, 580]], 1]);
  const none = await walk({ pages: without(57), end: END, budget: 30, turns: TRADE_TRIES });
  assert.deepEqual([none.done, none.missing, none.read.at(-1)], [true, [[0, 580]], 58]);
  const many = await walk({ pages: without(...ALL.slice(0, 60)), end: END, listed: ALL, budget: 30, turns: 2 * TRADE_TRIES });
  assert.deepEqual([many.done, many.missing.length, many.missing.at(-1)], [true, 11, [0, 510]], "it does not go through every one of many");
});

test("while the engine does not answer at all, nothing is left out", async () => {
  let up = false;
  const down = await walk({ pages: () => null, end: END, listed: ALL, turns: 50 });
  assert.deepEqual([down.done, down.missing], [false, []]);
  // It comes back between the question whether it does and the next one.
  const back = await walk({ pages: (before, limit) => { up ||= before === 1; return up ? every(before, limit) : null; }, end: END, listed: ALL, turns: 50 });
  assert.deepEqual([back.done, back.missing, back.read.length], [true, [], 100]);
});

test("an engine that is behind says nothing about a trade", async () => {
  // Every engine that is asked for trades has not got to the end of the walk, and one that has answers that it is there.
  const behind = await walk({ pages: (before, limit) => ({ ...every(before, limit), applied: before === 1 ? 1_000 : 60 }), end: END, listed: ALL, turns: 50 });
  assert.deepEqual([behind.done, behind.missing, behind.read, behind.error instanceof EngineBehind], [false, [], [], true]);
});

test("each trade that fails for a while has its own tries", async () => {
  const failures = new Map([[80, TRADE_TRIES - 1], [40, TRADE_TRIES - 1]]);
  const { done, missing, read } = await walk({
    pages: (before, limit) => {
      const page = every(before, limit);
      const failing = page.of.find((number) => (failures.get(number) ?? 0) > 0);
      if (failing === undefined) return page;
      if (limit === 1) failures.set(failing, failures.get(failing)! - 1);
      return null;
    }, end: END, listed: ALL, turns: 3 * TRADE_TRIES,
  });
  assert.deepEqual([done, missing, read.length], [true, [], 100]);
});

test("where an archive ends is taken from the last checkpoint in it", async () => {
  // Trades before 95 were archived, and some of those are still there: they happened.
  const pages = () => ({ of: [100, 99, 98, 97, 96, 95, 93, 91], cut: 95 });
  const plan = { pages, headers: [{ checkpoint: 94, ms: 940 }] };
  const exact = await walk({ ...plan, backTo: 940 });
  assert.deepEqual([exact.read.at(-1), exact.from, exact.through, exact.missing, exact.error], [91, 0, 10_000, [[0, 940]], undefined]);
  const spared = await walk({ ...plan, backTo: 941 });
  assert.deepEqual([spared.from, spared.missing], [941, []], "one from the next millisecond on needs none of them");
  const later = await walk({ pages, backTo: 940, headers: [{ checkpoint: 200, ms: 945 }] });
  assert.deepEqual([later.from, later.missing], [0, [[0, 945]]], "the last one came no later than that");
  assert.deepEqual((await walk({ pages, backTo: 940 })).missing, [[0, 950]], "nor than the first that is left");
});
