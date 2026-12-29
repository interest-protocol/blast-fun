import { coinWithBalance, Transaction, type TransactionArgument, type TransactionObjectArgument } from "@mysten/sui/transactions";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { ACCOUNT_CAP_TYPE, ADMIN_TYPE, AFTERMATH_PACKAGE, AFTERMATH_POSITIONS, CLOCK, INTEGRATOR_INFO_TYPE, MONEY_PRICE, REGISTRY, type PartnerFee, type SharedRef } from "./contract.ts";
import { CLOSING_TICKET, stopHash, TICKET_SUI, type StopTicket } from "./stops.ts";

/** The steps that our Aftermath transactions are put together from. */

export type PerpsMarket = Readonly<{ clearingHouse: SharedRef; price: SharedRef }>;
/** `cap` is the owner's key to the account. */
export type PerpsAccount = Readonly<{ account: SharedRef; cap: SharedRef }>;

const ONE = 10n ** 18n;
/** The type arguments of nearly every call: the market's money, and with it the right of the account's owner. */
export const money = () => [USDC_COIN_TYPE];
export const owners = () => [USDC_COIN_TYPE, ADMIN_TYPE];

/** An account inside a transaction, from its objects or just made. */
export type Held = Readonly<{ account: TransactionObjectArgument; cap: TransactionObjectArgument }>;

export const shared = (tx: Transaction, ref: SharedRef, mutable: boolean) => tx.sharedObjectRef({ ...ref, mutable });
export const held = (tx: Transaction, { account, cap }: PerpsAccount): Held => ({ account: shared(tx, account, true), cap: shared(tx, cap, false) });

export function call(tx: Transaction, name: string, typeArguments: string[], args: TransactionArgument[]) {
  return tx.moveCall({ target: `${AFTERMATH_PACKAGE}::${name}`, typeArguments, arguments: args });
}

export function transactionOf(sender: string): Transaction {
  const tx = new Transaction();
  tx.setSender(sender);
  return tx;
}

/** Blast pays the network fee, so the gas coin is never the person's. Only a stop's ticket takes from it. */
export function deposit(tx: Transaction, { account, cap }: Held, atoms: bigint): void {
  const paid = tx.add(coinWithBalance({ type: USDC_COIN_TYPE, balance: atoms, useGasCoin: false }));
  call(tx, "account::deposit_collateral", owners(), [account, cap, shared(tx, REGISTRY, false), paid]);
}

/** Exactly this much margin. An order may also take its own from the free balance, but then the bytes don't say how much. */
export function allocate(tx: Transaction, clearingHouse: TransactionObjectArgument, { account, cap }: Held, atoms: bigint): void {
  call(tx, "clearing_house::allocate_collateral", owners(), [clearingHouse, cap, account, tx.pure.u64(atoms)]);
}

export function deallocate(tx: Transaction, market: PerpsMarket, clearingHouse: TransactionObjectArgument, { account, cap }: Held, atoms: bigint): void {
  call(tx, "clearing_house::deallocate_collateral", owners(), [
    clearingHouse, cap, account, shared(tx, market.price, false), shared(tx, MONEY_PRICE, false), tx.pure.u64(atoms), shared(tx, CLOCK, false),
  ]);
}

export function withdrawn(tx: Transaction, { account, cap }: Held, atoms: TransactionArgument) {
  return call(tx, "account::withdraw_collateral", money(), [account, cap, shared(tx, REGISTRY, false), atoms]);
}

/** The account to trade with. `made` is there when it was made just now, and must then go to `keepAccount` at the end. */
export type Begun = Readonly<{ own: Held; made: TransactionObjectArgument | null }>;

/** Uses the account or makes one, puts the money in, and allows Blast's fee. */
export function beginAccount(tx: Transaction, ask: Readonly<{ account: PerpsAccount | null; spend: bigint; approveFee: PartnerFee | null }>): Begun {
  const made = ask.account ? null : call(tx, "account::create_account", money(), [shared(tx, REGISTRY, true)]);
  const own: Held = ask.account ? held(tx, ask.account) : { account: made![0]!, cap: made![2]! };
  deposit(tx, own, ask.spend);
  if (ask.approveFee) allowFee(tx, own, ask.approveFee);
  return { own, made: made ? made[1]! : null };
}

/** Once for an account: the most that Blast may take from its trades. A second time the contract refuses it. */
export function allowFee(tx: Transaction, { account, cap }: Held, { integratorId, fee }: PartnerFee): void {
  call(tx, "account::add_integrator_config", owners(), [account, cap, shared(tx, REGISTRY, false), tx.pure.u32(integratorId), tx.pure.u32(fee)]);
}

/** The fee of one trade, as the contract takes it. */
export const feeOfTrade = (tx: Transaction, fee: PartnerFee | null) => (fee
  ? call(tx, "account::create_integrator_info", [], [tx.pure.u32(fee.integratorId), tx.pure.u32(fee.fee)])
  : tx.moveCall({ target: "0x1::option::none", typeArguments: [INTEGRATOR_INFO_TYPE] }));

/** A new account becomes usable by later transactions, and its key goes to the person. */
export function keepAccount(tx: Transaction, { own, made }: Begun, sender: string): void {
  if (!made) return;
  call(tx, "account::consume_policy_and_share_account", money(), [own.account, made]);
  const holder = tx.moveCall({ target: "0x2::party::single_owner", arguments: [tx.pure.address(sender)] });
  // Unlike a plain object of the wallet, two open transactions can use it without blocking each other.
  tx.moveCall({ target: "0x2::transfer::public_party_transfer", typeArguments: [ACCOUNT_CAP_TYPE], arguments: [own.cap, holder] });
}

/** An account's first step in a market, once ever. */
export function useMarket(tx: Transaction, clearingHouse: TransactionObjectArgument, { account, cap }: Held): void {
  call(tx, "clearing_house::create_market_position", owners(), [clearingHouse, cap, account]);
}

/**
 * Nothing happens unless the position is still this one: billionths, below zero for a short. A stop may close it, or
 * another trade change it, between the screen and the signature. A set that holds the one size gives it up only for itself.
 */
export function assertPosition(tx: Transaction, clearingHouse: TransactionObjectArgument, { account }: Held, size: bigint): void {
  const position = call(tx, "clearing_house::position", money(), [clearingHouse, call(tx, "account::account_id", money(), [account])]);
  const [now] = tx.moveCall({ target: `${AFTERMATH_POSITIONS}::position::base_and_quote_amounts`, arguments: [position] });
  const expected = tx.moveCall({ target: "0x2::vec_set::singleton", typeArguments: ["u256"], arguments: [tx.pure.u256(BigInt.asUintN(256, size * 10n ** 9n))] });
  tx.moveCall({ target: "0x2::vec_set::remove", typeArguments: ["u256"], arguments: [expected, now!] });
}

export function setLeverage(tx: Transaction, clearingHouse: TransactionObjectArgument, { account, cap }: Held, leverage: number): void {
  call(tx, "clearing_house::set_position_initial_margin_ratio", owners(), [clearingHouse, cap, account, tx.pure.u256(marginRatio(leverage))]);
}

/** Without this a waiting order could open the position again after a close. */
export function cancelOrders(tx: Transaction, clearingHouse: TransactionObjectArgument, { account, cap }: Held, orders: readonly bigint[]): void {
  if (orders.length > 0) call(tx, "clearing_house::cancel_orders", owners(), [clearingHouse, cap, account, tx.pure.vector("u128", [...orders])]);
}

/** The contract's order types. The phone accepts `ALL_OR_NOTHING` alone for a trade that fills now, the others for one that waits. */
export const ORDER_TYPE = { STANDARD: 0n, ALL_OR_NOTHING: 1n, ONLY_WAITS: 2n } as const;

export type SessionOrder = Readonly<{
  direction: "long" | "short";
  /** Billionths, on the market's lot and tick. */
  size: bigint; worstPrice: bigint;
  fee: PartnerFee | null;
  type: bigint;
  /** Our own number for the order. */
  clientId: bigint | null;
  expiresAtMs: bigint | null;
  reduce: boolean;
  /** Moves all margin above the leverage's need to the account's free money. */
  freeMargin: boolean;
}>;

/** A trade in its session. `reduce` can only make the position smaller. The market that comes back must be shared again. */
export function trade(tx: Transaction, market: PerpsMarket, clearingHouse: TransactionObjectArgument, { account, cap }: Held, order: SessionOrder) {
  const sells = (order.direction === "short") !== order.reduce;
  const fee = feeOfTrade(tx, order.fee);
  const session = call(tx, "clearing_house::start_session", owners(), [
    clearingHouse, cap, account, shared(tx, market.price, false), shared(tx, MONEY_PRICE, false), fee, shared(tx, CLOCK, false),
  ]);
  call(tx, "clearing_house::place_limit_order", money(), [
    session, tx.pure.bool(sells), tx.pure.u64(order.size), tx.pure.u64(order.worstPrice), tx.pure.u64(order.type),
    tx.pure.option("u64", order.clientId), tx.pure.bool(order.reduce), tx.pure.option("u64", order.expiresAtMs),
  ]);
  const [back] = call(tx, "clearing_house::end_session", owners(), [session, cap, account, tx.pure.bool(false), tx.pure.bool(order.freeMargin)]);
  return back!;
}

export function shareMarket(tx: Transaction, clearingHouse: TransactionObjectArgument): void {
  call(tx, "clearing_house::share", money(), [clearingHouse]);
}

/** In a market that Aftermath has closed for good, at its last price. Needs no fresh price, and no order. */
export function settle(tx: Transaction, clearingHouse: TransactionObjectArgument, { account }: Held, orders: readonly bigint[]): void {
  call(tx, "clearing_house::close_position_at_settlement_prices", money(), [clearingHouse, account, tx.pure.vector("u128", [...orders])]);
}

/** Everything free in the account goes to the wallet, or nothing happens when that is less than `least`. */
export function withdrawAll(tx: Transaction, own: Held, least: bigint, to: string): void {
  const all = withdrawn(tx, own, call(tx, "account::collateral_balance", money(), [own.account]));
  const [floor] = tx.splitCoins(all, [least]);
  tx.mergeCoins(all, [floor!]);
  tx.transferObjects([all], to);
}

/** A ticket that is there, and our address in it. */
export type Ticket = Readonly<{ id: string; executor: string }>;

/** Changes `ticket` in its place, or makes one. */
export function setStop(tx: Transaction, { account, cap }: Held, stop: StopTicket, ticket: Ticket | null): void {
  const registry = shared(tx, REGISTRY, false);
  const hash = tx.pure.vector("u8", stopHash(stop));
  if (ticket) {
    // A change doesn't touch the address, so the new values would wait for one that no longer runs.
    if (ticket.executor !== stop.executor) throw new RangeError("A ticket of an older address must be cancelled and made again.");
    call(tx, "stop_orders::edit_stop_order_ticket_details", owners(), [account, cap, registry, tx.pure.id(ticket.id), hash]);
    return;
  }
  const [locked] = tx.splitCoins(tx.gas, [TICKET_SUI]);
  call(tx, "stop_orders::create_stop_order_ticket", owners(), [
    account, cap, registry, tx.pure.vector("address", [stop.executor]), tx.pure.option("address", null), locked!, tx.pure.u64(CLOSING_TICKET), hash,
  ]);
}

/** The SUI in a ticket was Blast's, so it goes back to the coin that pays the network fee. */
export function cancelTickets(tx: Transaction, { account, cap }: Held, tickets: readonly string[]): void {
  for (const ticket of tickets) {
    const locked = call(tx, "stop_orders::cancel", owners(), [account, cap, shared(tx, REGISTRY, false), tx.pure.id(ticket)]);
    tx.mergeCoins(tx.gas, [locked]);
  }
}

/** Rounded up, so a leverage like 3x never asks for a hair more than the market allows. */
export function marginRatio(leverage: number): bigint {
  if (!Number.isInteger(leverage) || leverage < 1) throw new RangeError("The leverage must be a whole number from 1.");
  const times = BigInt(leverage);
  return (ONE + times - 1n) / times;
}
