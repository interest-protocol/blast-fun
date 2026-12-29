import { createHash } from "node:crypto";
import type { Transaction } from "@mysten/sui/transactions";

import {
  allocate, assertPosition, beginAccount, cancelOrders, cancelTickets, deallocate, held, keepAccount, ORDER_TYPE, setLeverage, shared, shareMarket, trade, transactionOf, useMarket, withdrawn,
  type PerpsAccount, type PerpsMarket,
} from "@blast/core/modules/perps/aftermath/calls.ts";
import type { Opening } from "./transactions.ts";

/**
 * Limit orders: they wait in Aftermath's book until the price comes, fill in parts, and hold their margin in the market
 * meanwhile. An order's `worstPrice` is its limit.
 */

/** `standard` fills what it can at once and the rest waits. `post_only` only waits: when it would fill at once, nothing happens. */
export type WaitingMode = "standard" | "post_only";
export const WAITING_TYPES: Readonly<Record<WaitingMode, bigint>> = { standard: ORDER_TYPE.STANDARD, post_only: ORDER_TYPE.ONLY_WAITS };

/** Every waiting order ends some day, so none stays in the book that the person forgot. */
type Terms = Readonly<{ orderId: string; mode: WaitingMode; expiresAtMs: number }>;
export type LimitOpening = Omit<Opening, "stop"> & Terms;
export type LimitClosing = Pick<Opening, "sender" | "market" | "direction" | "size" | "worstPrice" | "fee"> & Terms & Readonly<{ account: PerpsAccount }>;
export type OrderRemoval = Readonly<{
  sender: string; account: PerpsAccount;
  markets: readonly Readonly<{
    market: PerpsMarket;
    /** Aftermath's numbers of the orders. None when only the money of an ended order is left there. */
    orders: readonly bigint[];
    /** USDC atoms out of this market. Zero when the orders held nothing, or the position needs it. */
    returns: bigint;
  }>[];
}>;

/** Our number for an order in the book, from the app's own id: the phone works out the same one. */
export function clientNumber(orderId: string): bigint {
  return createHash("sha256").update(orderId, "utf8").digest().readBigUInt64BE(0);
}

const termsOf = ({ orderId, mode, expiresAtMs }: Terms) => ({ type: WAITING_TYPES[mode], clientId: clientNumber(orderId), expiresAtMs: BigInt(expiresAtMs) });

/** Places an order that opens a position or adds to one. A first one makes the account too, all of it or none. */
export function limitOpenTransaction(ask: LimitOpening): Transaction {
  const tx = transactionOf(ask.sender);
  const begun = beginAccount(tx, ask);
  cancelTickets(tx, begun.own, ask.cancelTickets);
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  cancelOrders(tx, clearingHouse, begun.own, ask.cancelOrders);
  if (ask.holds === null) useMarket(tx, clearingHouse, begun.own);
  else assertPosition(tx, clearingHouse, begun.own, ask.holds);
  allocate(tx, clearingHouse, begun.own, ask.spend);
  setLeverage(tx, clearingHouse, begun.own, ask.leverage);
  shareMarket(tx, trade(tx, ask.market, clearingHouse, begun.own, { ...ask, ...termsOf(ask), reduce: false, freeMargin: false }));
  keepAccount(tx, begun, ask.sender);
  return tx;
}

/** Places an order that only makes the position smaller. No money moves. */
export function limitCloseTransaction(ask: LimitClosing): Transaction {
  const tx = transactionOf(ask.sender);
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  shareMarket(tx, trade(tx, ask.market, clearingHouse, held(tx, ask.account), { ...ask, ...termsOf(ask), reduce: true, freeMargin: false }));
  return tx;
}

/** Takes orders out of the book, and sends the money they held to the wallet. All of them or none. */
export function removeOrdersTransaction(ask: OrderRemoval): Transaction {
  if (ask.markets.length === 0 || ask.markets.some(({ orders, returns }) => orders.length === 0 && returns === 0n)) throw new RangeError("Each market needs an order to cancel or money to take back.");
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  for (const { market, orders, returns } of ask.markets) {
    const clearingHouse = shared(tx, market.clearingHouse, true);
    cancelOrders(tx, clearingHouse, own, orders);
    if (returns > 0n) deallocate(tx, market, clearingHouse, own, returns);
  }
  const total = ask.markets.reduce((sum, { returns }) => sum + returns, 0n);
  if (total > 0n) tx.transferObjects([withdrawn(tx, own, tx.pure.u64(total))], ask.sender);
  return tx;
}
