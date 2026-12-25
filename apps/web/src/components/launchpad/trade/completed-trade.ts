// What a completed curve trade actually did, read from its checkpointed
// transaction: the configured launchpad's `Bought` or `Sold` event, decoded by
// the SDK. Nothing here trusts a digest alone.

import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { decodeLaunchpadEvent } from "@interest-protocol/blast-sdk/launchpad";
import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import { normalizeStructTag } from "@mysten/sui/utils";

import { routedPaidText } from "#web/components/social/coins/pay-route.ts";

import { parseTradeAmount } from "./amount.ts";
import type { CurveTradeInput } from "./curve-adapter.ts";
import type { QuoteAsset } from "./quote-asset.ts";

import { describeError } from "../transaction/errors.ts";
import { amtExact } from "@blast/core/web/exact-amount.ts";

export type CompletedTrade =
  /**
   * `quoteIn` is `Bought.quote_in`: the SUI the curve kept, already net of `quoteRefund`. `paid`: a
   * Buy paid from another coin, what the signed trade spent of it and the quote coin the swap landed.
   */
  | Readonly<{ kind: "Bought"; quoteIn: bigint; quoteRefund: bigint; memeOutNet: bigint; paid?: RoutedPayment }>
  | Readonly<{ kind: "Sold"; memeIn: bigint; quoteOutNet: bigint }>;

/** A routed Buy's payment: `atoms` of the pay coin swapped into at least `landedAtoms` of the curve's quote coin. */
export type RoutedPayment = Readonly<{ atoms: bigint; decimals: number; symbol: string; landedAtoms: bigint }>;

/** The routed payment a signed Buy made, from its input; null when it paid the curve's quote coin directly. */
export function routedPaymentOf(input: Pick<CurveTradeInput, "amount" | "payment">): RoutedPayment | null {
  const { payment } = input;
  if (!payment) return null;
  const amount = parseTradeAmount(input.amount, payment.decimals);
  if (!amount.ok || !/^\d+$/.test(payment.quoteAmount)) return null;
  return { atoms: amount.atomic, decimals: payment.decimals, symbol: payment.symbol, landedAtoms: BigInt(payment.quoteAmount) };
}

/** The completed trade with the routed payment its signed input made, so receipts say both amounts. */
export function withRoutedPayment(trade: CompletedTrade, input: Pick<CurveTradeInput, "amount" | "payment"> | undefined): CompletedTrade {
  if (trade.kind !== "Bought" || !input) return trade;
  const paid = routedPaymentOf(input);
  return paid ? { ...trade, paid } : trade;
}

/** Both sides of a routed Buy's payment: `25 SUI → 50.12 USDC`. */
export function routedPaymentText(paid: RoutedPayment, quote: Pick<QuoteAsset, "decimals" | "symbol">): string {
  return routedPaidText(paid, { atoms: paid.landedAtoms, decimals: quote.decimals, symbol: quote.symbol });
}

export type CompletedTradeRead = Readonly<{ status: "ok"; trade: CompletedTrade }> | Readonly<{ status: "unavailable"; message: string }>;

type TradeTransaction = Readonly<{ digest: string; checkpoint: string | null; events: readonly SuiClientTypes.Event[] | undefined }>;

/** The curve trade a transaction's own events tell of: the first, or that of `memeType` where it trades many coins. */
export function completedTradeIn(transaction: TradeTransaction, deployment: BlastDeployment, memeType?: string): CompletedTrade | null {
  for (const [eventIndex, event] of (transaction.events ?? []).entries()) {
    try {
      // Only the event itself is read here, so one that has no checkpoint yet still counts.
      const decoded = decodeLaunchpadEvent({ ...event, checkpoint: transaction.checkpoint ?? "0", transactionDigest: transaction.digest, eventIndex }, deployment.packages.launchpad);
      if (memeType !== undefined && decoded.memeType !== normalizeStructTag(memeType)) continue;
      if (decoded.kind === "Bought") {
        const { payload } = decoded;
        return { kind: "Bought", quoteIn: payload.quote_in, quoteRefund: payload.quote_refund, memeOutNet: payload.meme_out_net };
      }
      if (decoded.kind === "Sold") {
        const { payload } = decoded;
        const fees = payload.protocol_quote_fee + payload.creator_quote_fee;
        return { kind: "Sold", memeIn: payload.meme_in_gross, quoteOutNet: payload.quote_out_gross - fees };
      }
    } catch {
      // Another package's event, or another event: not a trade outcome.
    }
  }
  return null;
}

export async function readCompletedTrade(client: ClientWithCoreApi, deployment: BlastDeployment, digest: string): Promise<CompletedTradeRead> {
  try {
    const result = await client.core.getTransaction({ digest, include: { events: true, effects: true } });
    const transaction = result.Transaction;
    if (result.$kind !== "Transaction" || !transaction?.status.success) {
      return { status: "unavailable", message: "The transaction did not complete." };
    }
    const trade = completedTradeIn(transaction, deployment);
    return trade ? { status: "ok", trade } : { status: "unavailable", message: "The transaction has no completed trade event from this deployment." };
  } catch (error) {
    return { status: "unavailable", message: describeError(error) };
  }
}

/** Written as every other trade's are (`trade-result.ts`), what the trader received rounded down; the transaction's own page has every decimal. */
export function completedTradeAmounts(trade: CompletedTrade, decimals: number, quoteDecimals: number) {
  return trade.kind === "Bought"
    ? { meme: amtExact({ n: trade.memeOutNet, scale: decimals }, "floor"), quote: amtExact({ n: trade.quoteIn, scale: quoteDecimals }) }
    : { meme: amtExact({ n: trade.memeIn, scale: decimals }), quote: amtExact({ n: trade.quoteOutNet, scale: quoteDecimals }, "floor") };
}

/** What a completed trade did, in words, from its event. */
export function describeCompletedTrade(trade: CompletedTrade, symbol: string, decimals: number, quote: Pick<QuoteAsset, "decimals" | "symbol"> = { decimals: 9, symbol: "SUI" }): string {
  const amounts = completedTradeAmounts(trade, decimals, quote.decimals);
  if (trade.kind === "Bought" && trade.paid) return `Bought ${amounts.meme} ${symbol} · Paid ${routedPaymentText(trade.paid, quote)}.`;
  return `${trade.kind} ${amounts.meme} ${symbol} for ${amounts.quote} ${quote.symbol}.`;
}

/** The toast's title for one completed curve trade: what its event said. */
export function curveTradeTitle(trade: CompletedTrade, curve: Readonly<{ symbol: string; decimals: number; quote: Pick<QuoteAsset, "decimals" | "symbol"> }>): string {
  return describeCompletedTrade(trade, curve.symbol, curve.decimals, curve.quote).replace(/\.$/, "");
}
