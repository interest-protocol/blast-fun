/*
 * Home's one-tap buy, as decisions: where a curve buy's action stands, and the swap quote a ⚡
 * asks for. The runner (`QuickBuyRunner.tsx`) drives the shared trade paths with these.
 */
import { SOCIAL_TRADE_BASE_COINS, SOCIAL_TRADE_MAX_SLIPPAGE_BPS, type SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import type { CompletedTrade } from "#web/components/launchpad/trade/completed-trade.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";
import { splitDiagnostic } from "#web/lib/errors.ts";

import { amountWithSymbol } from "../coins/pay-route.ts";
import { payAtoms, type RowBuy } from "./phone-home-model.ts";

/** The words when a buy stops for a reason the trade path did not name. */
export const NOT_SENT = "Couldn’t buy. Nothing was sent.";
const MOVED = "The price moved. Tap again. Nothing was sent.";

export type CurveStep =
  | Readonly<{ kind: "wait" }>
  /** No wallet is attached yet: pick the first the source offers (the session's own wallet). */
  | Readonly<{ kind: "choose" }>
  /** `sent`: submitted, and the chain does not show it yet. */
  | Readonly<{ kind: "done"; digest: string; sent: boolean }>
  /** The trader said no in the wallet: a cancel, not a failure. Nothing was sent. */
  | Readonly<{ kind: "cancelled"; message: string }>
  /** `review`: the fresh read changed what the tap agreed to; the action is cancelled, nothing signed. */
  | Readonly<{ kind: "failed"; message: string; review?: boolean }>;

/** A one-tap curve buy's action after its submit: wait, pick the wallet, or finish. */
export function curveStep(state: ActionState<unknown>): CurveStep {
  switch (state.phase) {
    case "choosing-signer": return { kind: "choose" };
    case "succeeded": return { kind: "done", digest: state.digest, sent: false };
    case "ambiguous": return { kind: "done", digest: state.digest, sent: true };
    case "rejected": return { kind: "cancelled", message: shortMessage(state.message) };
    case "failed": return { kind: "failed", message: shortMessage(state.message) };
    case "blocked": return { kind: "failed", message: shortMessage(state.block.message) };
    case "review": return { kind: "failed", message: MOVED, review: true };
    // A submit that never started (an amount the curve refuses) leaves the action editing.
    case "editing": return { kind: "failed", message: state.notice ? shortMessage(state.notice.message) : NOT_SENT };
    default: return { kind: "wait" };
  }
}

/**
 * What a buy that filled the curve really paid, by its own event: the curve keeps what it still needed and gives
 * the rest back. Undefined when it kept all of it, or was paid through another coin.
 */
export function curveKept(read: CompletedTrade | "unavailable", quote: Readonly<{ decimals: number; symbol: string }> | undefined): string | undefined {
  if (read === "unavailable" || read.kind !== "Bought" || read.paid || read.quoteRefund === 0n) return undefined;
  return quote && amountWithSymbol(read.quoteIn, quote.decimals, quote.symbol);
}

/** A trade path's message without its diagnostic code. */
export function shortMessage(message: string): string {
  return splitDiagnostic(message).text.trim() || NOT_SENT;
}

/** A Home trade's slippage in basis points: whole, at least 0.01% and at most the 5% a quote accepts. */
export function homeSlippage(bps: number | undefined): number {
  return Math.min(SOCIAL_TRADE_MAX_SLIPPAGE_BPS, Math.max(1, Math.round(bps ?? 100)));
}

/** The swap quote a ⚡ on a graduated coin asks for: exactly the amount, in the pay coin; null when it does not parse. */
export function swapQuoteRequest(buy: RowBuy): SocialTradeQuoteRequest | null {
  const atoms = payAtoms(buy.amount, buy.pay);
  if (atoms === null || atoms <= 0n) return null;
  return { in_coin: SOCIAL_TRADE_BASE_COINS[buy.pay], out_coin: buy.action.coin.coin_type, side: "buy", amount_in: atoms.toString(), slippage_bps: homeSlippage(buy.action.slippageBps) };
}
