import type { MarketEntry } from "./api.ts";
import { WAD, type MarketOnChain, type PositionOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { readOrderNumber, waitingOrderId, type OrderOnChain } from "./lists.ts";
import { BILLIONTH, ceilTo, holdingOf, leverageOf, markPrice, MILLIONTH, profitAt } from "@blast/core/modules/perps/aftermath/numbers.ts";
import type { Now } from "./plans.ts";
import type { PlanHolding, PlanMarket } from "./waiting-plans.ts";

/** What Sui and Aftermath's lists say, as the whole numbers of `waiting-plans.ts`. */

/** Down also below zero, where a plain division goes up. */
const floorDiv = (value: bigint, by: bigint) => (value >= 0n ? value / by : -((-value + by - 1n) / by));

export function planMarket({ market, book, blastFee, nowMs }: Now): PlanMarket {
  return {
    tick: market.tick, lot: market.lot, mostLeverage: leverageOf(market.initialRatio), mark: markPrice(market, nowMs) / BILLIONTH, money: market.money.price / BILLIONTH,
    leastOrder: ceilTo(market.leastOrderUsd, MILLIONTH) / MILLIONTH, bids: book?.bids ?? [], asks: book?.asks ?? [],
    fees: { taken: market.takerFee / MILLIONTH, waited: market.makerFee / MILLIONTH, blast: blastFee / MILLIONTH },
  };
}

/** Margin in the bytes that placed an order, by our number on it. Null when the app didn't place it. */
export type MarginOf = (clientId: string) => bigint | null;

/**
 * An account in one market. Null when the lists and Sui don't agree yet, because an order was just placed, filled or
 * cancelled: a cancel that misses one would leave it waiting. `account` is the number that every order must belong to.
 */
export function planHolding(market: MarketOnChain, position: PositionOnChain, ask: Readonly<{
  account: bigint; pending: MarketEntry["pendingOrders"]; onChain: ReadonlyMap<string, OrderOnChain>; marginOf: MarginOf; tickets: readonly string[]; nowMs: number;
}>): PlanHolding | null {
  const ours = [...ask.onChain.values()].flatMap(({ clientId }) => clientId ?? []);
  // Another site can put our number on a second order. Then nobody knows which one the app placed.
  const marginOf = (clientId: string | null) => (clientId === null || ours.filter((each) => each === clientId).length > 1 ? null : ask.marginOf(clientId));
  const orders = ask.pending.flatMap(({ orderId: number, currentSize: left, initialSize: full }) => {
    const more = ask.onChain.get(waitingOrderId(market.marketId, number));
    return more && more.account === ask.account && more.left === left ? [{ number, side: readOrderNumber(number).side, reduceOnly: more.reduceOnly, left, full, margin: marginOf(more.clientId) }] : [];
  });
  const waiting = (side: "buy" | "sell") => orders.reduce((sum, order) => (order.side === side ? sum + order.left : sum), 0n) * BILLIONTH;
  if (orders.length !== position.orders || waiting("buy") !== position.bids || waiting("sell") !== position.asks) return null;

  const holding = holdingOf(market, position, ask.nowMs);
  const profit = profitAt(holding, markPrice(market, ask.nowMs));
  return {
    base: position.base / BILLIONTH, margin: floorDiv(holding.margin, MILLIONTH), profit: floorDiv(profit * WAD, market.money.price * MILLIONTH), leverage: leverageOf(holding.ratio), orders, tickets: ask.tickets,
  };
}
