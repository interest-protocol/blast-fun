import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { pastLineOf, readPastLines } from "./past-lines.ts";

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
  assert.deepEqual([...await readPastLines(db, ["huge", "ok"])], [["ok", { from_ms: 60_000, closes_bps: [5_000, 10_000] }]]);
});
