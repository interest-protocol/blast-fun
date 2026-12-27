import assert from "node:assert/strict";
import test from "node:test";

import type { Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { factsOf } from "./board-facts.tsx";
import type { BoardItem, OrderUnits } from "./board-model.ts";
import type { Telling } from "./board-rows.tsx";

/** Ten coins bought for five of the quote coin, one buy of two. */
const bought = (quote: string) => ({
  id: "d", buy: true, asset: "0xa::moon::MOON", quote, allocation: 10_000_000n, remaining: 5_000_000n, paid: 5_000_000n, received: 10_000_000n, fills: [],
  dca: { failed: [], trades: [], overview: { totalTrades: 2, tradesRemaining: 1, intervalMs: 3_600_000, nextTrade: null } },
}) as unknown as Order;

/** What the card calls the average buy while the coin is at `price` in the quote coin and `cap` in dollars. */
function average(quote: string, symbol: string, price: number, cap: number) {
  const order = bought(quote);
  const units: OrderUnits = { asset: { symbol: "MOON", decimals: 6 }, quote: { symbol, decimals: 6 }, price, cap };
  const board = { orderUnits: () => units, worthOf: () => 1 };
  const item: BoardItem = { id: "d", kind: "dca", coinType: order.asset, order };
  return factsOf(item, { board, now: 0, hidden: false, positions: new Map() } as unknown as Telling).find(({ key }) => key === "average")?.value;
}

test("a buy that was paid in SUI keeps its average when SUI's dollar price moves", () => {
  assert.equal(average(SUI_COIN_TYPE, "SUI", 1, 2_000_000), "0.5 SUI");
  assert.equal(average(SUI_COIN_TYPE, "SUI", 1, 3_000_000), "0.5 SUI");
  assert.equal(average(USDC_COIN_TYPE, "USDC", 1, 2_000_000), "$1M cap", "a dollar is a dollar");
});
