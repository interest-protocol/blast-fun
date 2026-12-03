import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";

import {
  atomsDecimal,
  heldBuy,
  liveCoin,
  liveSummary,
  nextTicks,
  NO_TICKS,
  sellAtoms,
  sellCopy,
  spend,
  unsold,
} from "./portfolio-model.ts";

const key = (type: string) => type;
const STONE = "0xabc::stone::STONE";
const COIN = {
  coin_type: STONE,
  symbol: "STONE",
  name: "Stone Cut",
  decimals: 6,
  balance: "1000000000",
  value_usd: "1000.00",
  basis_usd: "800.00",
  basis_complete: true,
  pnl_usd: "200.00",
  pnl_multiple: "1.25",
} as PortfolioCoin;
const UNPRICED = { ...COIN, coin_type: "0xdef::fog::FOG", symbol: "FOG", value_usd: null } as PortfolioCoin;
const PORTFOLIO = { coins: [COIN, UNPRICED], balances: { sui: { atoms: "10000000000", usd: "30.00" } } } as unknown as SocialPortfolio;
const READY: PortfolioSummaryState = {
  status: "ready",
  summary: { total_usd: 1030, today: { usd: 50, pct: 5 }, wallet: { sui: { units: 10, usd: 30 }, usdc: { units: 0, usd: 0 } } },
};

test("a live price moves the coin, its gain, the total and today's move by the same dollars", () => {
  // 1,000 STONE at $1.10 = $1,100; 10 SUI at $3.50 = $35: +$105 since the read.
  const prices = new Map([[STONE, 1.1], [SUI_COIN_TYPE, 3.5], ["0xdef::fog::FOG", 9]]);
  const coin = liveCoin(COIN, 1.1);
  assert.equal(coin.value_usd, "1100.00");
  assert.equal(coin.pnl_usd, "300.00");
  assert.equal(coin.pnl_multiple, "1.3750");
  const live = liveSummary(READY, PORTFOLIO, prices, key);
  assert.equal(live.status, "ready");
  if (live.status !== "ready") return;
  // FOG had no value in the read, so it stays out of the total.
  assert.equal(live.summary.total_usd, 1135);
  assert.deepEqual(live.summary.today, { usd: 155, pct: 15.5 });
  assert.deepEqual(live.summary.wallet?.sui, { units: 10, usd: 35 });
  // No price: the read's figures, untouched.
  assert.equal(liveCoin(COIN, undefined), COIN);
  assert.equal(liveSummary(READY, PORTFOLIO, new Map(), key), READY);
});

test("a sale right after another is cut from what is left until the balance read moves", () => {
  const first = spend(undefined, "1000", 500n);
  assert.equal(unsold("1000", first), "500");
  const second = spend(first, "1000", 250n);
  assert.equal(unsold("1000", second), "250");
  assert.equal(unsold("1000", spend(second, "1000", 900n)), "0");
  // The read caught up: it is the truth again.
  assert.equal(unsold("250", second), "250");
});

test("a preset sells its share in atoms, and 100% is the whole balance exactly", () => {
  assert.equal(sellAtoms("1000000001", 100), 1000000001n);
  assert.equal(sellAtoms("1000000001", 25), 250000000n);
  assert.equal(atomsDecimal(250000000n, 6), "250");
  assert.equal(atomsDecimal(1000000001n, 6), "1000.000001");
  assert.equal(atomsDecimal(5n, 0), "5");
});

test("the sell line says about what it gets, in what, and how far the price may move", () => {
  assert.deepEqual(sellCopy({ pct: 50, symbol: "STONE", valueUsd: 2678, out: "SUI", slippageBps: 100, hidden: false }), {
    line: "You sell 50% of your STONE for about $1,339 in SUI. Price can move 1% before it lands.",
    go: "Sell $1,339",
  });
  assert.deepEqual(sellCopy({ pct: 25, symbol: "STONE", valueUsd: null, out: "USDC", slippageBps: 50, hidden: false }), {
    line: "You sell 25% of your STONE for USDC. Price can move 0.5% before it lands.",
    go: "Sell 25%",
  });
  assert.equal(sellCopy({ pct: 25, symbol: "STONE", valueUsd: 100, out: "SUI", slippageBps: 100, hidden: true }).line.includes("$"), false);
});

test("a figure flashes only when it moves a cent, in its direction; first sight is quiet", () => {
  const first = nextTicks(NO_TICKS, { today: 50, total: null });
  assert.deepEqual(first.marks, {});
  assert.equal(nextTicks(first, { today: 50.001 }), first);
  const up = nextTicks(first, { today: 52 });
  assert.deepEqual(up.marks.today, { tick: 1, fx: "up" });
  assert.deepEqual(nextTicks(up, { today: 40 }).marks.today, { tick: 2, fx: "down" });
});

test("a holding's ⚡ spends like a board row's: the swap in the saved coin, a curve in its quote coin", () => {
  const quick = { amount: "2", pay: "sui" as const, slippageBps: 100, amounts: { sui: "2", usdc: "10" } };
  const swap = heldBuy(COIN, { route: "swap" }, quick, { sui: "1000000000", usdc: "0" });
  assert.equal(swap?.route, "swap");
  assert.deepEqual(swap?.pill, { amount: "2", coin: "SUI", enough: false });
  const curve = heldBuy(COIN, { route: "curve", launchId: "0x1", out: "usdc" }, quick, null);
  assert.equal(curve?.amount, "10");
  assert.equal(curve?.action.coin.launch_id, "0x1");
  assert.equal(heldBuy(COIN, { route: "sheet" }, quick, null), null);
});
