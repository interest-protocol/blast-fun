import { Transaction } from "@mysten/sui/transactions";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { inStep } from "#web/components/social/trade/trade-turns.ts";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { aftermathPost, sameCoin, SUI_TYPE, SWAP_SLIPPAGE_BPS, type OrderFee, type OrderSteps } from "./aftermath-orders.ts";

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
/** The least room a swap needs to go through while the price moves by itself (0.25%, ours). With less, the trader is asked again. */
const LEAST_ROOM_BPS = 25;
/** The most SUI the swap may take beyond what it spends, for the network fee. */
export const GAS_ALLOWANCE = 100_000_000n;

export class PaySwapError extends Error {}

/** The swap would bring less than the order needs. `leastFor`: what paying another amount would bring at the least, at the price and gas just quoted. */
export class PaySwapShortError extends PaySwapError {
  readonly leastFor: (payAmount: bigint) => bigint;
  constructor(leastFor: (payAmount: bigint) => bigint) {
    super("The swap would bring too little for this order. Nothing was sent. Enter more.");
    this.leastFor = leastFor;
  }
}

/** The swap would bring `brings`, less than the press agreed to: the trader is asked about it. */
export class PaySwapLessError extends PaySwapError {
  readonly brings: bigint;
  constructor(brings: bigint) {
    super("The swap brings less than it did. Nothing was sent.");
    this.brings = brings;
  }
}

/** The wallet signed and the swap was sent, but what came of it is not known. */
export class PaySwapUnsureError extends PaySwapError {}

export type PaySwap = OrderSteps & Readonly<{
  payType: string;
  payAmount: bigint;
  quoteType: string;
  fee: OrderFee | null;
  /** The least the press agreed the swap brings, which the transaction itself holds to; undefined when the form could show no figure, so it has to ask. */
  agreed: bigint | undefined;
  /** Whether the order can be placed with what arrives: asked about the least the swap allows, before anything is signed. */
  covers: (received: bigint) => boolean;
  /** Whether the order can take all that arrives: asked about what the swap is expected to bring. */
  fits: (received: bigint) => boolean;
}>;

export async function swapIntoQuote(signer: LaunchpadSigner, swap: PaySwap): Promise<Readonly<{ received: bigint; digest: string }>> {
  const route = await aftermathPost<SwapRoute>("router/trade-route", {
    coinInType: swap.payType,
    coinOutType: swap.quoteType,
    coinInAmount: swap.payAmount,
    ...(swap.fee ? { externalFee: { recipient: swap.fee.feeRecipient, feePercentage: swap.fee.feeBps / 10_000 } } : {}),
  });
  const quoted = quotedOut(route);
  const room = roomBps(quoted, swap.agreed);
  // One the press did not agree to is still built, to tell what it brings now, and never signed.
  const slippageBps = room ?? SWAP_SLIPPAGE_BPS;
  const { txKind } = await aftermathPost<{ txKind: string }>("router/v1/transactions/trade", {
    walletAddress: signer.address, completeRoute: route, slippage: slippageBps / 10_000, isSponsoredTx: false,
  });
  const client = createMainnetClient();
  const transaction = Transaction.fromKind(txKind);
  transaction.setSender(signer.address);
  const bytes = await inStep(() => transaction.build({ client }));
  // Asked of the quote, not of the simulation: the swap may land anywhere down to the quote less its slippage and all its gas.
  const gas = BigInt(transaction.getData().gasData.budget ?? GAS_ALLOWANCE);
  if (!swap.covers(leastReceived(quoted, swap.quoteType, gas, slippageBps))) throw new PaySwapShortError((pay) => leastReceived(quoted * pay / swap.payAmount, swap.quoteType, gas));
  const simulated = await inStep(() => client.core.simulateTransaction({ transaction: bytes, include: { balanceChanges: true } }));
  if (simulated.$kind !== "Transaction") throw new PaySwapError("The swap would fail on chain. Nothing was signed.");
  const { balanceChanges } = simulated.Transaction;
  const problem = unexpectedChange(balanceChanges, signer.address, swap);
  if (problem) throw new PaySwapError(`The swap moved coins Blast did not expect (${problem}). Nothing was signed.`);
  const arrives = gained(balanceChanges, signer.address, swap.quoteType);
  if (!(swap.fits(quoted) && swap.fits(arrives))) throw new PaySwapError("The swap would bring more than one order can hold. Nothing was sent. Enter a smaller amount.");
  // SUI that arrives was simulated with its gas already paid.
  const swapped = sameCoin(swap.quoteType, SUI_TYPE) ? arrives + gas : arrives;
  const least = swapped < quoted ? swapped : quoted;
  if (room === null || swap.agreed === undefined || least < swap.agreed) throw new PaySwapLessError(least);
  await swap.checkPrice();
  const signed = await signer.signTransaction(bytes);
  if (signed.bytes !== toBase64(bytes)) throw new PaySwapError("The wallet signed a different transaction. Nothing was sent.");
  await swap.beforeSend();
  const answer = await swap.sent(bytes, () => client.core.executeTransaction({ transaction: bytes, signatures: [signed.signature], include: { balanceChanges: true } }))
    .catch(() => { throw new PaySwapUnsureError("The swap was sent but not confirmed. Check your wallet before trying again."); });
  if (answer.$kind !== "Transaction") throw new PaySwapError("The swap failed on chain. Only the network fee was spent.");
  const received = gained(answer.Transaction.balanceChanges, signer.address, swap.quoteType);
  if (received <= 0n) throw new PaySwapUnsureError("The swap landed but no coin arrived. Check your wallet before trying again.");
  return { received, digest: answer.Transaction.digest };
}

/** What the router quotes. `coinOut.amount` already leaves out the fee we ask it to take. */
type SwapRoute = Readonly<{ coinOut?: Readonly<{ amount?: unknown }> }>;

function quotedOut(route: SwapRoute): bigint {
  const quoted = route.coinOut?.amount;
  if (typeof quoted !== "bigint") throw new PaySwapError("The swap quote could not be read. Nothing was signed.");
  return quoted;
}

/**
 * How far below its quote the swap may land and still bring what the press agreed to, up to `SWAP_SLIPPAGE_BPS`. Null
 * when the press agreed to nothing, or left too little room.
 */
export function roomBps(quoted: bigint, agreed: bigint | undefined): number | null {
  if (agreed === undefined || quoted <= 0n) return null;
  const room = Number(((quoted - agreed) * 10_000n) / quoted);
  return room < LEAST_ROOM_BPS ? null : Math.min(room, SWAP_SLIPPAGE_BPS);
}

/**
 * The least the swap may leave in the wallet and still land: its quote less the slippage it is built
 * with, and less all the gas it may spend when it brings SUI. Exported for tests.
 */
export function leastReceived(quoted: bigint, quoteType: string, gas: bigint, slippageBps = SWAP_SLIPPAGE_BPS): bigint {
  const least = (quoted * BigInt(10_000 - slippageBps)) / 10_000n;
  return sameCoin(quoteType, SUI_TYPE) ? least - gas : least;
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
