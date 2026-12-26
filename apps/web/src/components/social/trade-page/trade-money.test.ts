import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import type { DcaOrder, LimitOrder } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { coinRates, dearestFirst, limitLines, orderMoney, typeNote, walletParts } from "./trade-money.ts";

const MOON = coinKey("0xa1::moon::MOON")!;
const STRAY = coinKey("0xb2::stray::STRAY")!;
const NOW = 1_800_000_000_000;
const created = { timestamp: NOW - 60_000, txnDigest: "create" };

/** A limit order on Moon (6 decimals) with SUI (9): `sold` for at least `asked`. */
const limit = (sold: LimitOrder["allocatedCoin"], asked: LimitOrder["buyCoin"], currentAmountSold = 0n): LimitOrder =>
  ({ objectId: "limit", allocatedCoin: sold, buyCoin: asked, currentAmountSold, currentAmountBought: 0n, created, expiryTimestamp: NOW + 1, status: "Active" });
const dca = (coin: string, amount: bigint, totalSpent: bigint, next: number): DcaOrder => ({
  objectId: "dca", failed: [], trades: [],
  overview: { created, allocatedCoin: { coin, amount }, buyCoin: { coin: MOON, amount: 0n }, totalSpent, intervalMs: 1, totalTrades: 5, tradesRemaining: 4, nextTrade: { timestamp: next } },
});
const held = (coin_type: string, balance: string, value_usd: string | null) => ({ coin_type, symbol: "X", decimals: 6, balance, value_usd } as PortfolioCoin);
const wallet = (summary: Record<string, unknown>) => ({ status: "ready", summary: { total_usd: 1, wallet: { sui: { units: 1, usd: 300 }, usdc: { units: 1, usd: 100 } }, ...summary } } as unknown as PortfolioSummaryState);

test("the wallet's parts add up to its total: the SUI and USDC to spend are not counted as coins again", () => {
  assert.deepEqual(walletParts(wallet({ breakdown: { coins: 1_000, committed: 50, claimable: 5 } })), { coins: 600, cash: 400, presales: 55 });
  const unpriced = wallet({ breakdown: { coins: null, committed: null, claimable: null }, known_breakdown: { coins: 700, committed: 20, claimable: 0 } });
  assert.deepEqual(walletParts(unpriced), { coins: 300, cash: 400, presales: 20 }, "what is known, when a coin has no price");
  assert.equal(walletParts({ status: "loading" } as PortfolioSummaryState), null);
});

test("money in orders is what they still hold, and an order without a price is never zero", () => {
  const rates = coinRates([held(MOON, "2000000", "10")], 4);
  assert.equal(orderMoney({ dca: [], limit: [] }, rates), null);
  // 4 of 10 SUI spent leaves $24; 2 MOON at $5 is $10.
  assert.deepEqual(orderMoney({ dca: [dca(SUI_COIN_TYPE, 10_000_000_000n, 4_000_000_000n, NOW)], limit: [limit({ coin: MOON, amount: 2_000_000n }, { coin: SUI_COIN_TYPE, amount: 1n })] }, rates), { usd: 34, more: false });
  const stray = dca(STRAY, 5n, 0n, NOW);
  assert.deepEqual(orderMoney({ dca: [stray], limit: [] }, rates), { usd: null, more: true });
  assert.deepEqual(orderMoney({ dca: [stray, dca(USDC_COIN_TYPE, 3_000_000n, 0n, NOW)], limit: [] }, rates), { usd: 3, more: true });
  assert.deepEqual(orderMoney({ dca: [dca(USDC_COIN_TYPE, 3_000_000n, 0n, NOW)], limit: null }, rates), { usd: 3, more: true }, "limits the wallet has not shown yet");
});

test("a type says when its next trade comes, never a time that has passed", () => {
  const at = (...times: number[]) => ({ limit: null, dca: times.map((time) => dca(SUI_COIN_TYPE, 1n, 0n, time)) });
  assert.equal(typeNote("DCA", at(NOW + 9 * 3_600_000, NOW + 4 * 3_600_000, NOW - 1), NOW), "next in 4h");
  assert.equal(typeNote("DCA", at(NOW - 1), NOW), "1 open");
  assert.equal(typeNote("DCA", at(), NOW), null);
  assert.equal(typeNote("Limit", at(NOW + 1), NOW), null, "not known without the wallet's signature");
  assert.equal(typeNote("Limit", undefined, NOW), null);
});

test("a limit's line is SUI atoms for one coin atom, on its own side and coin", () => {
  const buy = limit({ coin: SUI_COIN_TYPE, amount: 3_000_000_000n }, { coin: MOON, amount: 2_000_000n });
  const sell = limit({ coin: MOON, amount: 4_000_000n }, { coin: SUI_COIN_TYPE, amount: 10_000_000_000n });
  assert.deepEqual(limitLines([buy, sell], MOON, SUI_COIN_TYPE), [{ id: "orders", price: "1500", label: "Buy" }, { id: "orders", price: "2500", label: "Sell" }]);
  assert.deepEqual(limitLines([sell], STRAY, SUI_COIN_TYPE), []);
  assert.deepEqual(limitLines([sell], MOON, USDC_COIN_TYPE), [], "a chart in another coin has no place for it");
});

test("with 60 coins the page opens on the dearest, wherever the wallet lists it", () => {
  const coins = Array.from({ length: 60 }, (_, index) => held(`0x${(index + 16).toString(16)}::coin::COIN`, "1", index === 55 ? "900" : index === 3 ? null : "1"));
  assert.equal(dearestFirst(coins)[0], coinKey("0x47::coin::COIN"));
  assert.equal(dearestFirst(coins).length, 60);
});

test("the page never opens by itself on a dollar or a listed coin without a chart, however much of it is held", () => {
  const coins = [held(USDC_COIN_TYPE, "1", "9000"), held(listedType("HARBOR"), "1", "800"), held(MOON, "1", "2")];
  assert.deepEqual(dearestFirst(coins), [MOON]);
});
