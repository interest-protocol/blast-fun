import { Transaction } from "@mysten/sui/transactions";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { aftermathPost, sameCoin, SUI_TYPE, SWAP_SLIPPAGE_BPS, type OrderFee } from "./aftermath-orders.ts";

/**
 * Paying for an order with a coin other than the order's quote coin (owner
 * rule 2026-12-17): Aftermath's router first swaps it into the quote coin, in
 * its own transaction, then the order is placed with what arrived. Two wallet
 * approvals, one press (owner decision 2026-12-17). Blast's fee applies to the
 * swap as it does to a market trade.
 *
 * The router's transaction is Aftermath's bytes, so before the wallet signs it
 * is simulated and refused unless the sender only spends the pay coin (and SUI
 * for gas) and only gains the quote coin.
 */
const SLIPPAGE = SWAP_SLIPPAGE_BPS / 10_000;
/** The most SUI the swap may take beyond what it spends, for the network fee. */
const GAS_ALLOWANCE = 100_000_000n;

export class PaySwapError extends Error {}

export type PaySwap = Readonly<{ payType: string; payAmount: bigint; quoteType: string; fee: OrderFee | null }>;

export async function swapIntoQuote(signer: LaunchpadSigner, swap: PaySwap): Promise<Readonly<{ received: bigint; digest: string }>> {
  const route = await aftermathPost<unknown>("router/trade-route", {
    coinInType: swap.payType,
    coinOutType: swap.quoteType,
    coinInAmount: swap.payAmount,
    ...(swap.fee ? { externalFee: { recipient: swap.fee.feeRecipient, feePercentage: swap.fee.feeBps / 10_000 } } : {}),
  });
  const { txKind } = await aftermathPost<{ txKind: string }>("router/v1/transactions/trade", {
    walletAddress: signer.address, completeRoute: route, slippage: SLIPPAGE, isSponsoredTx: false,
  });
  const client = createMainnetClient();
  const transaction = Transaction.fromKind(txKind);
  transaction.setSender(signer.address);
  const bytes = await transaction.build({ client });
  const simulated = await client.core.simulateTransaction({ transaction: bytes, include: { balanceChanges: true } });
  if (simulated.$kind !== "Transaction") throw new PaySwapError("The swap would fail on chain. Nothing was signed.");
  const problem = unexpectedChange(simulated.Transaction.balanceChanges, signer.address, swap);
  if (problem) throw new PaySwapError(`The swap moved coins Blast did not expect (${problem}). Nothing was signed.`);
  const signed = await signer.signTransaction(bytes);
  if (signed.bytes !== toBase64(bytes)) throw new PaySwapError("The wallet signed a different transaction. Nothing was sent.");
  const answer = await client.core.executeTransaction({ transaction: bytes, signatures: [signed.signature], include: { balanceChanges: true } });
  if (answer.$kind !== "Transaction") throw new PaySwapError("The swap failed on chain. Only the network fee was spent.");
  const received = gained(answer.Transaction.balanceChanges, signer.address, swap.quoteType);
  if (received <= 0n) throw new PaySwapError("The swap landed but no coin arrived. Check your wallet before trying again.");
  return { received, digest: answer.Transaction.digest };
}

type Change = Readonly<{ coinType: string; address: string; amount: string }>;

const mine = (change: Change, sender: string) => normalizeSuiAddress(change.address) === normalizeSuiAddress(sender);

function gained(changes: readonly Change[] | undefined, sender: string, coinType: string): bigint {
  return (changes ?? []).filter((change) => mine(change, sender) && sameCoin(change.coinType, coinType)).reduce((sum, change) => sum + BigInt(change.amount), 0n);
}

/** The first change to the sender's balances the swap should not make, or null. Exported for tests. */
export function unexpectedChange(changes: readonly Change[] | undefined, sender: string, swap: PaySwap): string | null {
  if (gained(changes, sender, swap.quoteType) <= 0n) return "no quote coin arrives";
  for (const change of changes ?? []) {
    const amount = BigInt(change.amount);
    if (!mine(change, sender) || amount >= 0n) continue;
    if (-amount > allowedLoss(change.coinType, swap)) return `${change.coinType.split("::").pop() ?? "a coin"} −${-amount}`;
  }
  return null;
}

/** What the sender may lose of a coin: the pay coin's amount, SUI for gas, nothing else. */
function allowedLoss(coinType: string, swap: PaySwap): bigint {
  const gas = sameCoin(coinType, SUI_TYPE) ? GAS_ALLOWANCE : 0n;
  return sameCoin(coinType, swap.payType) ? swap.payAmount + gas : gas;
}
