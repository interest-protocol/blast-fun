import assert from "node:assert/strict";
import test from "node:test";
import { homeTradersPageSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { account, board, clockMs } from "./example-board.ts";
import {
  STALE_PNL_MS,
  compactPnl,
  leaderOf,
  money,
  pnlAsOf,
  tied,
} from "./scores.ts";

test("the example board is a valid traders page", () => {
  assert.doesNotThrow(() => homeTradersPageSchema.parse(board));
});

test("a figure is dated only past 15 minutes, with the day and year when they differ", () => {
  assert.equal(pnlAsOf(undefined, clockMs), null);
  assert.equal(pnlAsOf(clockMs - STALE_PNL_MS, clockMs), null);
  assert.deepEqual(pnlAsOf(clockMs - STALE_PNL_MS - 60_000, clockMs), {
    day: null,
    time: "09:44 UTC",
  });
  assert.deepEqual(pnlAsOf(clockMs - 26 * 60 * 60_000, clockMs), {
    day: "Dec 13",
    time: "08:00 UTC",
  });
  assert.deepEqual(pnlAsOf(Date.UTC(2025, 11, 31, 23, 5), clockMs), {
    day: "Dec 31, 2025",
    time: "23:05 UTC",
  });
});

test("a tie at the top names no leader and marks every tied row", () => {
  const a = account(1, "alpha", "10.00");
  const b = account(1, "bravo", "10.00");
  const c = account(3, "charlie", "5.00");
  assert.equal(leaderOf([a, b, c]), undefined);
  assert.equal(leaderOf([a, c]), a);
  assert.ok(tied(a, [a, b, c]));
  assert.ok(!tied(c, [a, b, c]));
  assert.ok(!tied(account(1, "nobody", "1.00", { rank: null }), [a]));
});

test("a zero is never signed", () => {
  assert.equal(money("-0.00"), "$0.00");
  assert.equal(compactPnl("-0.00"), "$0.00");
  assert.equal(money("-0.01"), "−$0.01");
});
