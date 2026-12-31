import assert from "node:assert/strict";
import test from "node:test";
import { homeTradersPageSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { account, board, clockMs, heldCoin, miraResults } from "./example-board.ts";
import {
  STALE_PNL_MS,
  accountPlayer,
  boardPnl,
  compactPnl,
  leaderOf,
  money,
  noHoldings,
  pnlAsOf,
  resultsNow,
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

test("the board rounds to whole dollars and keeps the cents of less than one", () => {
  const read = ["938.18", "-90.00", "999.60", "1100.4", "0.45", "0", "-0.00"].map((value) => boardPnl(value));
  assert.deepEqual(read, ["+$938", "−$90", "+$1K", "+$1.1K", "+$0.45", "$0.00", "$0.00"]);
  assert.equal(boardPnl("12.70", false), "$13");
  assert.equal(boardPnl(null), "—");
});

test("an account keeps only a fresh, public figure", () => {
  const mira = accountPlayer(board.traders[0]!, clockMs)!;
  assert.deepEqual(mira, {
    wallet: null,
    callsign: "mira",
    name: "Mira",
    avatarUrl: null,
    rank: 1,
    pnlUsd: "1654321.22",
  });
  const unranked = account(9, "nobody", "5.00", { rank: null });
  assert.equal(accountPlayer(unranked, clockMs)!.rank, 0);
  const stale = account(5, "late", "9.00", {
    pnl_as_of_ms: clockMs - STALE_PNL_MS - 1,
  });
  assert.equal(accountPlayer(stale, clockMs)!.pnlUsd, null);
  const hidden = account(5, "shy", "9.00", {
    portfolio: { public: false, value_usd: null, pnl_usd: "9.00" },
  });
  assert.equal(accountPlayer(hidden, clockMs)!.pnlUsd, null);
});

test("an account without holdings to show says why, and says nothing when they were not read", () => {
  const of = (pnl: string, rest: Parameters<typeof account>[3]) => noHoldings(account(5, "shy", pnl, rest));
  assert.equal(of("9.00", { holdings: [], holdings_total: 0 }), "Sold out");
  assert.equal(of("0.00", { holdings: [], holdings_total: 0 }), "No coins");
  assert.equal(of("9.00", { holdings_public: false, holdings_total: 0 }), "Private");
  assert.equal(of("9.00", { portfolio: { public: false, value_usd: null, pnl_usd: "9.00" } }), "Private");
  assert.equal(of("9.00", { holdings: undefined, holdings_total: undefined }), null);
});

test("the three sums still give the figure when prices move, and a coin outside the list keeps its part", () => {
  const holding = {
    usd: "1000.00",
    total: 3,
    coins: [
      // A million bought for $5,000, and as many again received: only the bought part gains.
      heldCoin("PIP", 1, "3000.00", { cost_usd: "5000.00", value_usd: "16000.00", balance: "2" + "0".repeat(15) }),
      heldCoin("GIFT", 2, "0.00", { cost_usd: "0", value_usd: "10.00", bought: "0" }),
    ],
  };
  const results = { ...miraResults, holding };
  const at = (price: string | null) => resultsNow(results, (coin) => coin.endsWith("PIP") ? { price, cap: 4_000_000 } : undefined);

  const moved = at("0.004");
  const [pip, gift] = moved.holding.coins;
  assert.equal(pip!.value_usd, "8000.00");
  assert.equal(pip!.pnl_usd, "-1000.00");
  // Bought at $0.005 a coin, a quarter over today's cap.
  assert.equal(pip!.entryCap, 5_000_000);
  assert.equal(gift!.value_usd, "10.00");
  assert.equal(moved.holding.usd, "-3000.00", "the third coin's −$2,000 stays in the sum");
  assert.equal(moved.pnlUsd, "1647774.22");

  // A price of zero is a price nobody knows, not a coin that lost it all.
  for (const unknown of [null, "0"]) {
    const unpriced = at(unknown);
    assert.equal(unpriced.holding.usd, "1000.00");
    assert.equal(unpriced.holding.coins[0]!.pnl_usd, "3000.00");
    assert.equal(unpriced.holding.coins[0]!.entryCap, null);
  }
});
