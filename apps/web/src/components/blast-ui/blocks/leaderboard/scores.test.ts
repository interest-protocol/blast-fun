import assert from "node:assert/strict";
import test from "node:test";
import { homeTradersPageSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";
import {
  account,
  accountScore,
  board,
  clockMs,
} from "./example-board.ts";
import {
  STALE_PNL_MS,
  accountPlayer,
  compactPnl,
  leaderOf,
  money,
  noHoldings,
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

test("an account sums its shared wallets' scores and keeps only a fresh, public figure", () => {
  const scores = [
    accountScore,
    { ...accountScore, realizedUsd: null, buys: 4, sells: 3, wins: 2, losses: 0 },
    { ...accountScore, realizedUsd: "-0.22", smart: false },
  ];
  const mira = accountPlayer(board.traders[0]!, scores, clockMs)!;
  assert.deepEqual(mira, {
    wallet: null,
    callsign: "mira",
    name: "Mira",
    avatarUrl: null,
    smart: true,
    realizedUsd: "654",
    buys: 10,
    sells: 7,
    wins: 4,
    losses: 2,
    rank: 1,
    pnlUsd: "1654321.22",
  });
  assert.equal(accountPlayer(board.traders[0]!, [], clockMs), undefined);
  const unranked = account(9, "nobody", "5.00", { rank: null });
  assert.equal(accountPlayer(unranked, scores, clockMs)!.rank, 0);
  const stale = account(5, "late", "9.00", {
    pnl_as_of_ms: clockMs - STALE_PNL_MS - 1,
  });
  assert.equal(accountPlayer(stale, scores, clockMs)!.pnlUsd, null);
  const hidden = account(5, "shy", "9.00", {
    portfolio: { public: false, value_usd: null, pnl_usd: "9.00" },
  });
  assert.equal(accountPlayer(hidden, scores, clockMs)!.pnlUsd, null);
});

test("an account without holdings to show says why, and says nothing when they were not read", () => {
  const of = (pnl: string, rest: Parameters<typeof account>[3]) => noHoldings(account(5, "shy", pnl, rest));
  assert.equal(of("9.00", { holdings: [], holdings_total: 0 }), "Sold out");
  assert.equal(of("0.00", { holdings: [], holdings_total: 0 }), "No coins");
  assert.equal(of("9.00", { holdings_public: false, holdings_total: 0 }), "Private");
  assert.equal(of("9.00", { portfolio: { public: false, value_usd: null, pnl_usd: "9.00" } }), "Private");
  assert.equal(of("9.00", { holdings: undefined, holdings_total: undefined }), null);
});
