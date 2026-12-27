import type { Transaction } from "@mysten/sui/transactions";

import {
  allocate, assertPosition, beginAccount, call, cancelOrders, cancelTickets, deallocate, deposit, held, keepAccount, money, ORDER_TYPE, setLeverage, setStop, settle, shared, shareMarket,
  trade, transactionOf, useMarket, withdrawAll, withdrawn, type PartnerFee, type PerpsAccount, type PerpsMarket,
} from "./calls.ts";
import { CLOCK, INTEGRATOR_INFO_TYPE, MONEY_PRICE, type SharedRef } from "./contract.ts";
import { stopValues, WHOLE_POSITION, type StopTicket } from "./stops.ts";

/**
 * The transactions of an Aftermath account, built by us and not by its API: every amount that leaves is a number in the
 * bytes, so the phone can compare it with the screen. Nothing here reads the chain.
 */

/** `size` and `worstPrice` count billionths, on the market's lot and tick. All of it fills at that price or better, or nothing. */
type MarketOrder = Readonly<{ direction: "long" | "short"; size: bigint; worstPrice: bigint; fee: PartnerFee | null }>;
export type Opening = MarketOrder & Readonly<{
  sender: string;
  market: PerpsMarket;
  /** Null makes the account in the same transaction. */
  account: PerpsAccount | null;
  /** USDC atoms from the wallet. All of it becomes the position's margin, so it is the most that can be lost. */
  spend: bigint;
  /** Always in the bytes, also when a position grows at the leverage it has, so that the phone can compare it. */
  leverage: number;
  /** The position on the screen, in billionths: 0 for none, below zero for a short. Null when the account never used this market. */
  holds: bigint | null;
  /** The highest fee the person allows Blast. Null when an earlier approval covers it. */
  approveFee: PartnerFee | null;
  stop: StopTicket | null;
  /** What an earlier position left in this market: its tickets would close the new one. Empty when a position grows. */
  cancelTickets: readonly string[];
  cancelOrders: readonly bigint[];
}>;
/**
 * `all` sends everything the account has free to the wallet, and nothing happens when that is less than `least`. `part`
 * sends exactly `atoms`, which may be none: left to itself, the contract would also take margin that the person added
 * for safety. `size` counts for a part; all closes whatever the position is by then.
 */
export type Closing = MarketOrder & Readonly<{
  sender: string; market: PerpsMarket; account: PerpsAccount;
  returns: Readonly<{ of: "all"; least: bigint } | { of: "part"; atoms: bigint }>;
  /** With `all`, every ticket and every waiting order of this market. */
  cancelTickets: readonly string[];
  cancelOrders: readonly bigint[];
}>;
export type Flip = MarketOrder & Readonly<{
  sender: string; market: PerpsMarket; account: PerpsAccount;
  /** For the new position. Its margin is what the old one leaves, and `add` USDC atoms from the wallet when that is too little. */
  leverage: number;
  add: bigint;
  stop: StopTicket | null;
  cancelTickets: readonly string[];
  cancelOrders: readonly bigint[];
}>;
/** Out of a market that Aftermath has closed for good and given its last price. */
export type Settlement = Readonly<{
  sender: string; market: PerpsMarket; account: PerpsAccount; least: bigint; cancelTickets: readonly string[]; cancelOrders: readonly bigint[];
}>;
export type StopChange = Readonly<{
  sender: string; account: PerpsAccount;
  /** `ticketId` changes a ticket in its place; null makes one. */
  set: Readonly<{ ticketId: string | null; stop: StopTicket }> | null;
  cancelTickets: readonly string[];
}>;
export type MarginChange = Readonly<{ sender: string; market: PerpsMarket; account: PerpsAccount; atoms: bigint }>;
export type Withdrawal = Readonly<{ sender: string; account: PerpsAccount; atoms: bigint }>;

const FILLS_NOW = { type: ORDER_TYPE.ALL_OR_NOTHING, clientId: null, expiresAtMs: null } as const;

/** Opens a position or adds to one. A first trade makes the account too, all of it or none. */
export function openTransaction(ask: Opening): Transaction {
  const tx = transactionOf(ask.sender);
  const begun = beginAccount(tx, ask);
  const { own } = begun;
  cancelTickets(tx, own, ask.cancelTickets);
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  cancelOrders(tx, clearingHouse, own, ask.cancelOrders);
  if (ask.holds === null) useMarket(tx, clearingHouse, own);
  else assertPosition(tx, clearingHouse, own, ask.holds);
  allocate(tx, clearingHouse, own, ask.spend);
  setLeverage(tx, clearingHouse, own, ask.leverage);
  shareMarket(tx, trade(tx, ask.market, clearingHouse, own, { ...ask, ...FILLS_NOW, reduce: false, freeMargin: false }));
  if (ask.stop) setStop(tx, own, ask.stop, null);
  keepAccount(tx, begun, ask.sender);
  return tx;
}

/** Closes a position or a part of it, and sends the money to the wallet. */
export function closeTransaction(ask: Closing): Transaction {
  const { returns } = ask;
  const size = returns.of === "all" ? WHOLE_POSITION : ask.size;
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  cancelOrders(tx, clearingHouse, own, ask.cancelOrders);
  const market = trade(tx, ask.market, clearingHouse, own, { ...ask, ...FILLS_NOW, size, reduce: true, freeMargin: returns.of === "all" });
  if (returns.of === "part" && returns.atoms > 0n) deallocate(tx, ask.market, market, own, returns.atoms);
  shareMarket(tx, market);
  cancelTickets(tx, own, ask.cancelTickets);
  if (returns.of === "all") withdrawAll(tx, own, returns.least, ask.sender);
  else if (returns.atoms > 0n) tx.transferObjects([withdrawn(tx, own, tx.pure.u64(returns.atoms))], ask.sender);
  return tx;
}

/** Brings the money out of a market that Aftermath has closed for good. */
export function settleTransaction(ask: Settlement): Transaction {
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  settle(tx, shared(tx, ask.market.clearingHouse, true), own, ask.cancelOrders);
  cancelTickets(tx, own, ask.cancelTickets);
  withdrawAll(tx, own, ask.least, ask.sender);
  return tx;
}

/**
 * Closes a position, however large it is by then, and opens `size` the other way. `direction` is that of the position that closes, and one
 * worst price counts for both orders, because both are on the same side of the book.
 */
export function flipTransaction(ask: Flip): Transaction {
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  if (ask.add > 0n) deposit(tx, own, ask.add);
  cancelTickets(tx, own, ask.cancelTickets);
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  cancelOrders(tx, clearingHouse, own, ask.cancelOrders);
  const closed = trade(tx, ask.market, clearingHouse, own, { ...ask, ...FILLS_NOW, size: WHOLE_POSITION, reduce: true, freeMargin: false });
  if (ask.add > 0n) allocate(tx, closed, own, ask.add);
  setLeverage(tx, closed, own, ask.leverage);
  const direction = ask.direction === "long" ? "short" : "long";
  shareMarket(tx, trade(tx, ask.market, closed, own, { ...ask, ...FILLS_NOW, direction, reduce: false, freeMargin: false }));
  if (ask.stop) setStop(tx, own, ask.stop, null);
  return tx;
}

/** Sets, changes or removes a position's stop loss and take profit. No money of the person moves. */
export function stopTransaction(ask: StopChange): Transaction {
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  cancelTickets(tx, own, ask.cancelTickets);
  if (ask.set) setStop(tx, own, ask.set.stop, ask.set.ticketId);
  return tx;
}

/**
 * Runs a ticket when its price is reached, sent and paid by our own address in it. The contract works out the hash from
 * these values and refuses others. The money stays in the person's account.
 */
export function runStopTransaction(ask: Readonly<{ market: PerpsMarket; account: SharedRef; ticketId: string; stop: StopTicket }>): Transaction {
  const tx = transactionOf(ask.stop.executor);
  const values = stopValues(ask.stop);
  const executor = call(tx, "clearing_house::no_domain_executor", [], []);
  const [, locked, market] = call(tx, "stop_orders::place_stop_order_sltp", money(), [
    shared(tx, ask.market.clearingHouse, true), shared(tx, ask.market.price, false), shared(tx, MONEY_PRICE, false), shared(tx, CLOCK, false),
    tx.pure.id(ask.ticketId), shared(tx, ask.account, true),
    tx.pure.option("u64", values.expires_at_ms), tx.pure.bool(values.is_limit_order), tx.pure.u8(values.trigger_price),
    tx.pure.option("u256", values.stop_loss), tx.pure.option("u256", values.take_profit), tx.pure.bool(values.position_is_short),
    tx.pure.u64(values.size), tx.pure.u64(values.limit_price), tx.pure.u64(values.order_type), tx.pure.vector("u8", ask.stop.salt),
    tx.moveCall({ target: "0x1::option::none", typeArguments: [INTEGRATOR_INFO_TYPE] }), executor,
  ]);
  tx.mergeCoins(tx.gas, [locked!]);
  shareMarket(tx, market!);
  return tx;
}

/** More margin for a position, from the wallet. */
export function addMarginTransaction(ask: MarginChange): Transaction {
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  deposit(tx, own, ask.atoms);
  allocate(tx, shared(tx, ask.market.clearingHouse, true), own, ask.atoms);
  return tx;
}

/** Margin back to the wallet. The contract refuses what the position's leverage needs. */
export function removeMarginTransaction(ask: MarginChange): Transaction {
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  deallocate(tx, ask.market, shared(tx, ask.market.clearingHouse, true), own, ask.atoms);
  tx.transferObjects([withdrawn(tx, own, tx.pure.u64(ask.atoms))], ask.sender);
  return tx;
}

/** Free money back to the wallet. */
export function withdrawTransaction(ask: Withdrawal): Transaction {
  const tx = transactionOf(ask.sender);
  tx.transferObjects([withdrawn(tx, held(tx, ask.account), tx.pure.u64(ask.atoms))], ask.sender);
  return tx;
}
