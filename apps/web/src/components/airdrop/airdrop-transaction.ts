import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag } from "@mysten/sui/utils";

import type { Recipient } from "#web/lib/airdrop/airdrop-model.ts";

/** What the first transaction moves into the sender's own address balance for the batches after it. */
export type SetAside = Readonly<{
  /** The airdropped coin the later batches send. */
  coinAtoms: bigint;
  /** SUI for the later batches' gas. */
  gasAtoms: bigint;
}>;

/**
 * One batch: each recipient's amount is deposited to their address balance
 * (`0x2::coin::send_funds`), so no coin object is created for them.
 *
 * Every amount is a `coinWithBalance` of the same type, which the SDK resolves into one
 * split: from the sender's address balance when it covers the batch (then the
 * transaction holds no owned object, and batches can run side by side), else from their
 * coins. SUI is drawn through the gas coin when it comes from coins, as the SDK requires.
 *
 * `setAside` (the first batch only) deposits the coin and gas the remaining batches need
 * into the sender's own address balance, so those resolve without owned objects.
 */
export function airdropBatchTransaction(input: Readonly<{
  sender: string;
  coinType: string;
  recipients: readonly Recipient[];
  setAside?: SetAside;
}>): Transaction {
  const coinType = normalizeStructTag(input.coinType);
  const sui = coinType === SUI_COIN_TYPE;
  const tx = new Transaction();
  tx.setSender(input.sender);
  const send = (atoms: bigint, type: string, to: string) => {
    if (atoms <= 0n) return;
    const coin = tx.add(coinWithBalance({ type, balance: atoms, useGasCoin: type === SUI_COIN_TYPE }));
    tx.moveCall({ target: "0x2::coin::send_funds", typeArguments: [type], arguments: [coin, tx.pure.address(to)] });
  };
  for (const recipient of input.recipients) send(recipient.atoms, coinType, recipient.address);
  const aside = input.setAside;
  if (aside) {
    if (sui) send(aside.coinAtoms + aside.gasAtoms, coinType, input.sender);
    else {
      send(aside.coinAtoms, coinType, input.sender);
      send(aside.gasAtoms, SUI_COIN_TYPE, input.sender);
    }
  }
  return tx;
}

type BuiltData = ReturnType<Transaction["getData"]>;

/**
 * Whether a built batch can be signed and sent beside others: it pays gas from the
 * address balance and names no owned object, so two batches can never lock the same
 * coin. A batch that uses coins runs alone and finishes before the next is built.
 */
export function runsInParallel(data: BuiltData): boolean {
  return data.gasData.payment?.length === 0 && data.inputs.every((input) => input.$kind === "Pure" || input.$kind === "FundsWithdrawal");
}

/** The last epoch a built batch can execute in, from its `ValidDuring` expiration; null when it has none. */
export function lastValidEpoch(data: BuiltData): bigint | null {
  const expiration = data.expiration;
  if (expiration?.$kind === "ValidDuring") return BigInt(expiration.ValidDuring.maxEpoch!);
  if (expiration?.$kind === "Epoch") return BigInt(expiration.Epoch);
  return null;
}

/** Extra SUI held back for the later batches' gas over the first batch's measured budget. */
const GAS_HEADROOM_PERCENT = 150n;

/**
 * SUI to set aside for `laterBatches` transactions, from the first batch's measured gas budget.
 * The first batch is the largest, and every transaction has a fixed minimum, so each later one
 * gets a whole budget, with headroom. Budgets cover the worst case: what goes unspent stays in
 * the sender's address balance.
 */
export function gasToSetAside(measuredBudget: bigint, laterBatches: number): bigint {
  if (laterBatches <= 0) return 0n;
  return (measuredBudget * BigInt(laterBatches) * GAS_HEADROOM_PERCENT) / 100n;
}

/** The most the whole airdrop's gas can cost: one measured budget per transaction. */
export function estimatedGas(measuredBudget: bigint, transactions: number): bigint {
  return measuredBudget * BigInt(Math.max(0, transactions));
}
