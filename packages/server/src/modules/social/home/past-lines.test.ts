import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { discoverPastLineOf, pastLineOf, readPastLines } from "./past-lines.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

test("a coin carries its last trades an hour before it turns quiet, so a board already open never loses its line", () => {
  const line = { from_ms: NOW - 40 * HOUR, closes_bps: [9_000, 10_000] };
  const row = (hoursAgo: number) => ({ pool_key: "a", last_trade_ms: NOW - hoursAgo * HOUR, spark: [[NOW - HOUR, "1"], [NOW, "1"]] as [number, string][] });
  assert.deepEqual(pastLineOf(new Map([["a", line]]), row(23.5), NOW), { past_line: line });
  assert.deepEqual(pastLineOf(new Map([["a", line]]), row(22.5), NOW), {}, "its own day line serves");
});

test("a close too large to draw drops that coin's line and keeps the others", async () => {
  const minute = (pool_key: string, at_ms: string, close: string) => ({ pool_key, at_ms, close });
  const rows = [minute("huge", "60000", "1e400"), minute("huge", "120000", "1"), minute("ok", "60000", "0.5"), minute("ok", "120000", "1")];
  const db = { read: async () => ({ rows }) } as unknown as ReadableDatabase;
  assert.deepEqual([...await readPastLines(db, [["huge"], ["ok"]])], [["ok", { from_ms: 60_000, to_ms: 120_000, closes_bps: [5_000, 10_000] }]]);
});

test("a coin's line is its live pool's, else its curve's, never the two joined, and its newest minute in any pool dates it", async () => {
  const minute = (pool_key: string, at: number, close: string) => ({ pool_key, at_ms: String(at * 60_000), close });
  const rows = [minute("curve", 1, "1"), minute("curve", 2, "2"), minute("dex", 100, "0.000001"), minute("dex", 200, "0"), minute("tape", 300, "3")];
  const db = { read: async () => ({ rows }) } as unknown as ReadableDatabase;
  const lines = await readPastLines(db, [["dex", "curve"], ["unswapped", "curve"], ["untraded"]]);
  assert.deepEqual([...lines], [
    ["dex", { from_ms: 6_000_000, to_ms: 12_000_000, closes_bps: [10_000] }],
    ["unswapped", { from_ms: 60_000, to_ms: 120_000, closes_bps: [5_000, 10_000] }],
  ], "a minute at no price dates the coin and draws nothing");
  assert.equal((await readPastLines(db, [["curve", "tape"]])).get("curve")?.to_ms, 18_000_000, "a trade in its second pool");
});

test("a Trending row is dated by its pool's newest trade, which an hour's window and a DEX pool's trade count miss", () => {
  const sent = (toHoursAgo: number, coin: { venue: string; window: "1h" | "24h"; latestHoursAgo?: number }) => {
    const line = { from_ms: NOW - 90 * HOUR, to_ms: NOW - toHoursAgo * HOUR, closes_bps: [9_000, 10_000] };
    const countedMs = coin.latestHoursAgo === undefined ? 0 : NOW - coin.latestHoursAgo * HOUR;
    const row = { venue: coin.venue, activity: { window: coin.window }, spark: [[NOW - HOUR, "1"], [NOW, "1.001"]] };
    return "past_line" in discoverPastLineOf(new Map([["a", line]]), "a", row as unknown as Parameters<typeof discoverPastLineOf>[2], countedMs, NOW);
  };
  assert.equal(sent(40, { venue: "bluefin", window: "1h" }), true, "quiet for a day, its two day points only its quote's drift");
  assert.equal(sent(3, { venue: "bluefin", window: "1h" }), false, "traded today, before the hour");
  assert.equal(sent(3, { venue: "cetus", window: "24h" }), false, "swapped today on a DEX, which counts no trade here");
  assert.equal(sent(3, { venue: "blast_curve", window: "24h" }), true, "only trades under a cent today: its reader calls it quiet");
  assert.equal(sent(40, { venue: "blast_curve", window: "1h", latestHoursAgo: 0.1 }), false, "a trade the minutes do not hold yet");
});
