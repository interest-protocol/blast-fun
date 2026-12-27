import { coinWithBalance, Transaction, type TransactionArgument } from "@mysten/sui/transactions";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { CLOCK, CONFIG, EXCHANGE, type Market, type Packages, type SharedObject } from "./contracts.ts";

/** An object by its id, or as a full reference when nothing should be read for it. */
type OwnedObject = Parameters<Transaction["object"]>[0];
/** The person's account at Parchment. Whoever holds `cap` owns it, and `share_account` gave that to the person. */
export type Account = Readonly<{ account: SharedObject; cap: OwnedObject }>;

export type Open = Readonly<{
  market: Market;
  isLong: boolean;
  leverage: bigint;
  /** What the position gets. The request's fee comes on top, out of the account. */
  marginAtoms: bigint;
  /** What moves from the wallet into the account first. */
  depositAtoms: bigint;
  /** The fee each request pays to the one who fills it, and the most it may be when the transaction runs. */
  execFeeAtoms: bigint;
  /** Blast's number at Parchment and its share of a win. */
  builder: Readonly<{ id: number; feeBps: number }> | null;
}>;
export type Close = Readonly<{ market: Market; positionId: bigint; /** 10000 closes everything. */ shareBps: number; execFeeAtoms: bigint }>;

/** Parchment stores a price with each request and fills without looking at it, so these say "any price". */
const ANY_HIGHER = 2n ** 128n - 1n;
const ANY_LOWER = 1n;
const anyPrice = (buys: boolean) => (buys ? ANY_HIGHER : ANY_LOWER);
/** A win counts on the whole size, or the request isn't filled. */
const WHOLE_SIZE_BPS = 10_000;

/** The calls that every transaction here is made of. Nothing else is ever called, and no other key gets rights. */
function calls(tx: Transaction, packages: Packages) {
  const shared = ({ objectId, initialSharedVersion }: SharedObject, mutable: boolean) => tx.sharedObjectRef({ objectId, initialSharedVersion, mutable });
  const call = (target: string, args: TransactionArgument[]) => tx.moveCall({ target, typeArguments: [USDC_COIN_TYPE], arguments: args });
  const exchange = () => shared(EXCHANGE, true);
  const config = () => shared(CONFIG, false);
  const clock = () => shared(CLOCK, false);
  const noTopUp = () => call("0x2::coin::zero", []);
  return {
    shared,
    newAccount: () => call(`${packages.core}::exchange::new_account`, [exchange(), config()]),
    shareAccount: (parts: TransactionArgument[]) => call(`${packages.core}::exchange::share_account`, parts),
    deposit: (account: TransactionArgument, cap: TransactionArgument, coin: TransactionArgument) => call(`${packages.core}::exchange::deposit`, [exchange(), config(), account, cap, coin]),
    withdraw: (account: TransactionArgument, cap: TransactionArgument, atoms: bigint) => call(`${packages.core}::exchange::withdraw`, [exchange(), config(), account, cap, tx.pure.u64(atoms)]),
    /** Stops the transaction when the fee is higher than the person was told. */
    feeAtMost: (market: Market, atoms: bigint) => call(`${packages.trade}::order::assert_exec_fee_at_most`, [shared(market, false), tx.pure.u64(atoms)]),
    approveBuilder: (account: TransactionArgument, cap: TransactionArgument, builder: NonNullable<Open["builder"]>) =>
      call(`${packages.trade}::builder::approve_builder`, [exchange(), config(), account, cap, tx.pure.u32(builder.id), tx.pure.u16(builder.feeBps)]),
    requestOpen: (account: TransactionArgument, cap: TransactionArgument, open: Open) =>
      call(`${packages.trade}::order::request_open`, [
        exchange(), shared(open.market, false), account, cap, config(), tx.pure.u64(open.marginAtoms), tx.pure.u64(open.leverage), tx.pure.bool(open.isLong),
        tx.pure.u64(WHOLE_SIZE_BPS), tx.pure.u128(anyPrice(open.isLong)), tx.pure.option("u32", open.builder?.id ?? null), noTopUp(), clock(),
      ]),
    cancel: (account: TransactionArgument, cap: TransactionArgument, order: SharedObject) => call(`${packages.trade}::order::cancel`, [exchange(), account, cap, config(), shared(order, true), clock()]),
    requestClose: (account: TransactionArgument, cap: TransactionArgument, { market, positionId, shareBps }: Close, isLong: boolean) =>
      call(`${packages.trade}::order::${shareBps === 10_000 ? "request_close" : "request_close_partial"}`, [
        exchange(), shared(market, false), account, cap, config(), tx.pure.u64(positionId), ...(shareBps === 10_000 ? [] : [tx.pure.u64(shareBps)]),
        tx.pure.u128(anyPrice(!isLong)), noTopUp(), clock(),
      ]),
  };
}

function start(sender: string, packages: Packages) {
  const tx = new Transaction();
  tx.setSender(sender);
  return { tx, to: calls(tx, packages) };
}

/** A first trade makes the account, and the wallet gets its key. `approveBuilder` is for the first trade with this fee. */
export function openTransaction(sender: string, packages: Packages, existing: Account | null, open: Open, approveBuilder: boolean): Transaction {
  const { tx, to } = start(sender, packages);
  // The coin comes first, so everything after it is the same for every wallet.
  const coin = open.depositAtoms > 0n ? tx.add(coinWithBalance({ type: USDC_COIN_TYPE, balance: open.depositAtoms, useGasCoin: false })) : null;
  const made = existing ? null : to.newAccount();
  const account = existing ? to.shared(existing.account, true) : made![0]!;
  const cap = existing ? tx.object(existing.cap) : made![1]!;
  if (coin) to.deposit(account, cap, coin);
  if (open.builder && approveBuilder) to.approveBuilder(account, cap, open.builder);
  to.feeAtMost(open.market, open.execFeeAtoms);
  to.requestOpen(account, cap, open);
  if (made) to.shareAccount([account, cap, made[2]!]);
  return tx;
}

export function closeTransaction(sender: string, packages: Packages, { account, cap }: Account, close: Close, isLong: boolean): Transaction {
  const { tx, to } = start(sender, packages);
  to.feeAtMost(close.market, close.execFeeAtoms);
  to.requestClose(to.shared(account, true), tx.object(cap), close, isLong);
  return tx;
}

/** Ends a request that nobody filled in time. Its money goes back into the account, and its fee is gone. */
export function cancelTransaction(sender: string, packages: Packages, { account, cap }: Account, order: SharedObject): Transaction {
  const { tx, to } = start(sender, packages);
  to.cancel(to.shared(account, true), tx.object(cap), order);
  return tx;
}

/** Dollars from the account back to the wallet that owns it, and to no other address. */
export function withdrawTransaction(sender: string, packages: Packages, { account, cap }: Account, atoms: bigint): Transaction {
  const { tx, to } = start(sender, packages);
  tx.transferObjects([to.withdraw(to.shared(account, false), tx.object(cap), atoms)], sender);
  return tx;
}
