import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { readStretch, TradesUnavailable, TradesUnclear, type Mark } from "./stretch.ts";

const QUOTE = `0x${"1".repeat(64)}::quote::QUOTE`;
const down = () => Response.json({ error: { code: "unavailable", message: "down" } }, { status: 503 });

/** Reads one coin whose trades are one a checkpoint at ten times its number, 1 to 100. The engine is at 1,000. */
async function read({ pages, end = null, backTo = 0, first = 10, max = 10, budget = 20, headers = [] }: Readonly<{
  /** What the engine answers to each request: which checkpoints, from when on it has all, or nothing. */
  pages: (before: number, limit: number, request: number) => Readonly<{ of: readonly number[]; cut?: number }> | null;
  end?: Mark | null; backTo?: number; first?: number; max?: number; budget?: number; headers?: readonly Mark[];
}>) {
  const asked: (readonly [before: number, limit: number])[] = [];
  let left = budget;
  const stretch = await readStretch({ source: { coinType: `0x${"a".repeat(64)}::coin::COIN` }, end, backTo, limits: { first, max }, more: () => (left -= 1) > 0 }, {
    origin: "https://infra.test", now: () => 1_000, timeoutMs: 1_000, statusCacheMs: 0, expected: null,
    fetch: async (input) => {
      const { searchParams } = new URL(String(input));
      const [before, limit] = [Number(searchParams.get("before")?.split(":")[0] ?? 101), Number(searchParams.get("limit"))];
      asked.push([before, limit]);
      const page = pages(before, limit, asked.length);
      return page === null ? down() : Response.json({
        ...(page.cut ? { archived_before: `${page.cut}:0:0:0` } : {}),
        trades: page.of.map((checkpoint) => ({
          cursor: `${checkpoint}:0:0:0`, checkpoint, timestamp_ms: 10 * checkpoint, digest: "1".repeat(44), pool_key: `bluefin:0x${"c".repeat(64)}`, venue: "bluefin", trader: null, side: "buy", kind: "swap",
          quote: QUOTE, quote_amount: "7", meme_amount: "1", price: "1", market_cap: null, inputs: null, labels: [], usd: null, volume_usd: null,
          venue_swap: { amount_in: "1", amount_out: "1", ref_amount: null, before_sqrt_price: "1", after_sqrt_price: "1", a_to_b: true },
        })),
        provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1_000, timestamp_ms: 10_000, observed_ms: 10_000, lag_ms: 0 },
      });
    },
  }, () => ({ read: async (_: string, [least]: [number]) => ({ rows: headers.filter(({ checkpoint }) => checkpoint >= least).slice(0, 1).map(({ checkpoint, ms }) => ({ checkpoint: String(checkpoint), timestamp_ms: String(ms) })) }) }) as unknown as ReadableDatabase);
  const { from, through, lostBefore, error, trades } = stretch;
  return { from, through, lostBefore, error, read: trades.map(({ timestampMs }) => timestampMs / 10), asked };
}

/** Every trade there is, some at a time. */
const every = (before: number, limit: number) => ({ of: Array.from({ length: Math.min(limit, before - 1) }, (_, index) => before - 1 - index) });

test("it goes back as far as it should, to the millisecond, and from an end", async () => {
  const newest = await read({ pages: every, backTo: 911 });
  assert.deepEqual([newest.from, newest.through, newest.asked, newest.error], [911, 10_000, [[101, 10]], undefined]);
  // More trades of the oldest one's millisecond may be on the next page.
  assert.deepEqual((await read({ pages: every, backTo: 910 })).asked, [[101, 10], [91, 10]]);
  const old = await read({ pages: every, end: { checkpoint: 51, ms: 505 }, backTo: 450 });
  assert.deepEqual([old.from, old.through, old.read[0]], [411, 505, 50]);
  assert.deepEqual((await read({ pages: every, first: 40, max: 200 })).from, 0, "there is nothing before the first trade");
});

test("a page that comes twice is not taken for the next one", async () => {
  const { from, error } = await read({ pages: (_, limit) => every(101, limit) });
  assert.deepEqual([from, error instanceof TradesUnclear], [911, true]);
  // Nor is one that begins with the last trade again.
  assert.ok((await read({ pages: (before, limit) => every(Math.min(before + 1, 101), limit) })).error instanceof TradesUnclear);
});

test("a page that cannot be read is asked for in smaller parts, up to the trade that is at fault", async () => {
  const { asked, read: trades, from, error } = await read({ pages: (before, limit) => (before - limit <= 57 && before > 57 ? null : every(before, limit)), first: 25, max: 25, budget: 30 });
  assert.equal(trades.at(-1), 58);
  assert.deepEqual([from, error instanceof TradesUnavailable], [581, true]);
  assert.deepEqual(asked.map(([, limit]) => limit), [25, 25, 5, 5, 5, 5, 1, 1, 1, 1].slice(0, asked.length));
});

test("a turn that has no pages left keeps what it read", async () => {
  const { from, read: trades, error } = await read({ pages: every, budget: 2 });
  assert.deepEqual([from, trades.length, error], [811, 20, undefined]);
});

test("where an archive ends is taken from the last checkpoint in it, and only from that one", async () => {
  // Trades before 95 were archived, and some of those are still there.
  const pages = () => ({ of: [100, 99, 98, 97, 96, 95, 93, 91], cut: 95 });
  const exact = await read({ pages, backTo: 940, headers: [{ checkpoint: 94, ms: 940 }] });
  assert.deepEqual([exact.read.at(-1), exact.from, exact.through, exact.lostBefore, exact.error], [95, 0, 10_000, 941, undefined]);
  const spared = await read({ pages, backTo: 941, headers: [{ checkpoint: 94, ms: 940 }] });
  assert.deepEqual([spared.from, spared.lostBefore, spared.error], [941, 0, undefined], "one from the next millisecond on needs none of them");
  const later = await read({ pages, backTo: 940, headers: [{ checkpoint: 200, ms: 945 }] });
  assert.deepEqual([later.from, later.lostBefore, later.error instanceof TradesUnavailable], [946, 0, true], "the last one came no later than that");
  assert.ok((await read({ pages, backTo: 940 })).error instanceof TradesUnavailable);
});
