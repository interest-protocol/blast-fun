import { coinWithBalance, Transaction, type TransactionArgument, type TransactionObjectArgument } from "@mysten/sui/transactions";

import { ACCOUNT_CAP_TYPE, ADMIN_TYPE, AFTERMATH_PACKAGE, CLOCK, INTEGRATOR_INFO_TYPE, PERPS_MONEY, REGISTRY, USDC_PRICE, type SharedRef } from "./contract.ts";

/**
 * The transactions of an Aftermath account, built by us and not by its API: every amount that leaves is a number in the
 * bytes, so the phone can compare it with the screen. Nothing here reads the chain.
 */

export type PerpsMarket = Readonly<{ clearingHouse: SharedRef; price: SharedRef }>;
/** `cap` is the owner's key to the account. */
export type PerpsAccount = Readonly<{ account: SharedRef; cap: SharedRef }>;
/** Blast's fee: the number that Aftermath gave us, and billionths of the size. */
export type PartnerFee = Readonly<{ integratorId: number; fee: number }>;

/** `size` and `worstPrice` count billionths, on the market's lot and tick. All of it fills at that price or better, or nothing. */
type MarketOrder = Readonly<{ direction: "long" | "short"; size: bigint; worstPrice: bigint; fee: PartnerFee | null }>;
export type Opening = MarketOrder & Readonly<{
  sender: string;
  market: PerpsMarket;
  /** Null makes the account in the same transaction. */
  account: PerpsAccount | null;
  /** USDC atoms from the wallet. All of it becomes the position's margin, so it is the most that can be lost. */
  spend: bigint;
  /** Null adds to the position that is there, at its leverage. A market the account never used needs `firstTime`. */
  start: Readonly<{ leverage: number; firstTime: boolean }> | null;
  /** The highest fee the person allows Blast. Null when an earlier approval covers it. */
  approveFee: PartnerFee | null;
}>;
export type Closing = MarketOrder & Readonly<{ sender: string; market: PerpsMarket; account: PerpsAccount; leastReturn: bigint }>;
export type MarginChange = Readonly<{ sender: string; market: PerpsMarket; account: PerpsAccount; atoms: bigint }>;
export type Withdrawal = Readonly<{ sender: string; account: PerpsAccount; atoms: bigint }>;

const FILL_ALL_OR_NOTHING = 1n;
const ONE = 10n ** 18n;
const USDC = [PERPS_MONEY];
const OWNER = [PERPS_MONEY, ADMIN_TYPE];

/** An account inside a transaction, from its objects or just made. */
type Held = Readonly<{ account: TransactionObjectArgument; cap: TransactionObjectArgument }>;

const shared = (tx: Transaction, ref: SharedRef, mutable: boolean) => tx.sharedObjectRef({ ...ref, mutable });
const held = (tx: Transaction, { account, cap }: PerpsAccount): Held => ({ account: shared(tx, account, true), cap: shared(tx, cap, false) });

function call(tx: Transaction, name: string, typeArguments: string[], args: TransactionArgument[]) {
  return tx.moveCall({ target: `${AFTERMATH_PACKAGE}::${name}`, typeArguments, arguments: args });
}

function transactionOf(sender: string): Transaction {
  const tx = new Transaction();
  tx.setSender(sender);
  return tx;
}

/** Blast pays the network fee, so the gas coin is never the person's and never touched. */
function deposit(tx: Transaction, { account, cap }: Held, atoms: bigint): void {
  const money = tx.add(coinWithBalance({ type: PERPS_MONEY, balance: atoms, useGasCoin: false }));
  call(tx, "account::deposit_collateral", OWNER, [account, cap, shared(tx, REGISTRY, false), money]);
}

/** Exactly this much margin. An order may also take its own from the free balance, but then the bytes don't say how much. */
function allocate(tx: Transaction, clearingHouse: TransactionObjectArgument, { account, cap }: Held, atoms: bigint): void {
  call(tx, "clearing_house::allocate_collateral", OWNER, [clearingHouse, cap, account, tx.pure.u64(atoms)]);
}

/** A trade in its session. `reduce` can only make the position smaller, and frees the margin that is no longer needed. */
function trade(tx: Transaction, market: PerpsMarket, clearingHouse: TransactionObjectArgument, { account, cap }: Held, order: MarketOrder & Readonly<{ reduce: boolean }>): void {
  const sells = (order.direction === "short") !== order.reduce;
  const fee = order.fee
    ? call(tx, "account::create_integrator_info", [], [tx.pure.u32(order.fee.integratorId), tx.pure.u32(order.fee.fee)])
    : tx.moveCall({ target: "0x1::option::none", typeArguments: [INTEGRATOR_INFO_TYPE] });
  const session = call(tx, "clearing_house::start_session", OWNER, [
    clearingHouse, cap, account, shared(tx, market.price, false), shared(tx, USDC_PRICE, false), fee, shared(tx, CLOCK, false),
  ]);
  call(tx, "clearing_house::place_limit_order", USDC, [
    session, tx.pure.bool(sells), tx.pure.u64(order.size), tx.pure.u64(order.worstPrice), tx.pure.u64(FILL_ALL_OR_NOTHING),
    tx.pure.option("u64", null), tx.pure.bool(order.reduce), tx.pure.option("u64", null),
  ]);
  const [back] = call(tx, "clearing_house::end_session", OWNER, [session, cap, account, tx.pure.bool(false), tx.pure.bool(order.reduce)]);
  call(tx, "clearing_house::share", USDC, [back!]);
}

/** Opens a position or adds to one. A first trade makes the account too, all of it or none. */
export function openTransaction(ask: Opening): Transaction {
  const tx = transactionOf(ask.sender);
  const made = ask.account ? null : call(tx, "account::create_account", USDC, [shared(tx, REGISTRY, true)]);
  const own: Held = ask.account ? held(tx, ask.account) : { account: made![0]!, cap: made![2]! };
  deposit(tx, own, ask.spend);
  if (ask.approveFee) {
    call(tx, "account::add_integrator_config", OWNER, [
      own.account, own.cap, shared(tx, REGISTRY, false), tx.pure.u32(ask.approveFee.integratorId), tx.pure.u32(ask.approveFee.fee),
    ]);
  }
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  if (ask.start?.firstTime) call(tx, "clearing_house::create_market_position", OWNER, [clearingHouse, own.cap, own.account]);
  if (ask.start) {
    call(tx, "clearing_house::set_position_initial_margin_ratio", OWNER, [clearingHouse, own.cap, own.account, tx.pure.u256(marginRatio(ask.start.leverage))]);
  }
  allocate(tx, clearingHouse, own, ask.spend);
  trade(tx, ask.market, clearingHouse, own, { ...ask, reduce: false });
  if (made) {
    call(tx, "account::consume_policy_and_share_account", USDC, [own.account, made[1]!]);
    const owner = tx.moveCall({ target: "0x2::party::single_owner", arguments: [tx.pure.address(ask.sender)] });
    // Unlike a plain object of the wallet, two open transactions can use it without blocking each other.
    tx.moveCall({ target: "0x2::transfer::public_party_transfer", typeArguments: [ACCOUNT_CAP_TYPE], arguments: [own.cap, owner] });
  }
  return tx;
}

/** Closes a position or a part of it, and sends all of the account's free money to the wallet: at least `leastReturn`, or nothing happens. */
export function closeTransaction(ask: Closing): Transaction {
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  trade(tx, ask.market, shared(tx, ask.market.clearingHouse, true), own, { ...ask, reduce: true });
  const free = call(tx, "account::collateral_balance", USDC, [own.account]);
  const money = withdrawn(tx, own, free);
  const [least] = tx.splitCoins(money, [ask.leastReturn]);
  tx.mergeCoins(money, [least!]);
  tx.transferObjects([money], ask.sender);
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
  call(tx, "clearing_house::deallocate_collateral", OWNER, [
    shared(tx, ask.market.clearingHouse, true), own.cap, own.account, shared(tx, ask.market.price, false), shared(tx, USDC_PRICE, false),
    tx.pure.u64(ask.atoms), shared(tx, CLOCK, false),
  ]);
  tx.transferObjects([withdrawn(tx, own, tx.pure.u64(ask.atoms))], ask.sender);
  return tx;
}

/** Free money back to the wallet. */
export function withdrawTransaction(ask: Withdrawal): Transaction {
  const tx = transactionOf(ask.sender);
  tx.transferObjects([withdrawn(tx, held(tx, ask.account), tx.pure.u64(ask.atoms))], ask.sender);
  return tx;
}

function withdrawn(tx: Transaction, { account, cap }: Held, atoms: TransactionArgument) {
  return call(tx, "account::withdraw_collateral", USDC, [account, cap, shared(tx, REGISTRY, false), atoms]);
}

/** Rounded up, so a leverage like 3x never asks for a hair more than the market allows. */
export function marginRatio(leverage: number): bigint {
  if (!Number.isInteger(leverage) || leverage < 1) throw new RangeError("The leverage must be a whole number from 1.");
  const times = BigInt(leverage);
  return (ONE + times - 1n) / times;
}
