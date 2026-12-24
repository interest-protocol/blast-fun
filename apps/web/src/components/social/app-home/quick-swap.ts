import { previewBuy } from "@interest-protocol/blast-sdk/launchpad";
import { minimumOut } from "@blast/core/lib/bps.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import { SOCIAL_TRADE_BASE_COINS, type SocialTradeQuote, type SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";

import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { warmTrade } from "../trade/load-trade";
import type { TradeKit, TradeSendInput, TradeSettlement } from "../trade/trade-kit";
import { isOffered, sealRefusalLine } from "../trades/trade-quote-view";
import type { Curve } from "#web/components/launchpad/trade/curve-read.ts";
import type { CurveTradeInput } from "#web/components/launchpad/trade/curve-adapter.ts";
import { tradeSide } from "../trade/trade-ticket";
import type { RowBuy } from "./phone-home-model";
import type { SellJob } from "./portfolio/SellRunner";
import { homeSlippage, NOT_SENT, shortMessage, swapQuoteRequest } from "./quick-buy-model";

export const NOT_SOLD = "Couldn’t sell. Nothing was sent.";

export type QuickSwapOutcome =
  /** `received`: what a sale brought in, "1.2 USDC". */
  | Readonly<{ kind: "ok"; sent: boolean; digest: string | null; received?: string; recheck?: () => Promise<TradeSettlement> }>
  | Readonly<{ kind: "failed"; message: string; unsure?: true }>
  | Readonly<{ kind: "cancelled"; message: string }>
  | Readonly<{ kind: "fallback" }>;

/**
 * A ⚡ on a pool coin: the Quick Buy amount in the Quick Buy coin, or, when that coin is short,
 * `payWith` — the other base coin and the atoms the router prices the Quick Buy amount at.
 */
export async function quickBuySwap(kit: TradeKit | null, buy: RowBuy, canSubmit: () => boolean, walletAddress?: string, payWith?: Readonly<{ coinType: string; symbol: string; decimals: number; atoms: bigint }>): Promise<QuickSwapOutcome> {
  const quick = swapQuoteRequest(buy);
  if (!quick) return { kind: "failed", message: NOT_SENT };
  const { coin } = buy.action;
  const request = payWith ? { ...quick, in_coin: payWith.coinType, side: tradeSide(payWith.coinType, quick.out_coin), amount_in: payWith.atoms.toString() } : quick;
  return quickSwap(kit, request, {
    canSubmit,
    walletAddress,
    coins: {
      in: payWith ? { symbol: payWith.symbol, decimals: payWith.decimals } : { symbol: buy.pill.coin, decimals: buy.pay === "sui" ? 9 : 6 },
      out: { symbol: coin.symbol, decimals: coin.decimals, iconUrl: coin.icon_url },
    },
  });
}

export function quickSellSwap(kit: TradeKit | null, job: SellJob): Promise<QuickSwapOutcome> {
  const { coin, payout: pay } = job;
  return quickSwap(kit, {
    in_coin: coin.coin_type,
    out_coin: SOCIAL_TRADE_BASE_COINS[pay],
    side: "sell",
    amount_in: job.atoms.toString(),
    slippage_bps: homeSlippage(job.slippageBps),
  }, {
    canSubmit: job.isCurrentViewer,
    walletAddress: job.walletAddress,
    coins: {
      in: { symbol: coin.symbol, decimals: coin.decimals, iconUrl: coin.icon_url },
      out: pay === "sui" ? { symbol: "SUI", decimals: 9 } : { symbol: "USDC", decimals: 6 },
    },
  });
}

/** Price the conversion into a curve's funding coin with the same wallet currency as the pill. */
export async function quickCurvePayment(kit: TradeKit | null, buy: RowBuy, launch: Curve["launch"], payWith?: Readonly<{ coinType: string; symbol: string; decimals: number; atoms: bigint }>): Promise<Pick<CurveTradeInput, "payment" | "minimumOut">> {
  const quick = swapQuoteRequest(buy);
  const input = quick && payWith ? { ...quick, in_coin: payWith.coinType, amount_in: payWith.atoms.toString() } : quick;
  if (!kit?.signedIn || !input) throw new Error(NOT_SENT);
  const out_coin = normalizeStructTag(launch.quoteType);
  const tolerance = homeSlippage(buy.action.slippageBps);
  // Reserve part of the end-to-end tolerance for curve price movement.
  const request = { ...input, out_coin, side: tradeSide(input.in_coin, out_coin), slippage_bps: Math.max(1, Math.floor(tolerance / 2)) };
  const answer = await kit.quote(request);
  if (answer.status === "ok" && answer.quote.offer_refused === "insufficient_balance") {
    throw new Error(`Not enough ${payWith?.symbol ?? buy.pill.coin}. Nothing was sent.`);
  }
  if (answer.status !== "ok" || !usableOffer(answer.quote, request)) throw new Error(NOT_SENT);
  const { quote_id, min_out, amount_out, expires_at_ms } = answer.quote;
  if (!quote_id || !min_out || !amount_out || !expires_at_ms) throw new Error(NOT_SENT);
  const expected = previewBuy(launch, BigInt(amount_out)).memeOutNet;
  const minimum = minimumOut(expected, BigInt(tolerance));
  if (minimum <= 0n || previewBuy(launch, BigInt(min_out)).memeOutNet < minimum) throw new Error(NOT_SENT);
  return {
    minimumOut: minimum,
    payment: { coinType: input.in_coin, symbol: payWith?.symbol ?? buy.pill.coin, decimals: payWith?.decimals ?? (buy.pay === "sui" ? 9 : 6),
      quoteId: quote_id, quoteAmount: min_out, expiresAtMs: expires_at_ms },
  };
}

/** Quote and submit a routed quick trade. Curve trades have their own signing path. */
async function quickSwap(
  kit: TradeKit | null,
  request: SocialTradeQuoteRequest,
  input: Pick<TradeSendInput, "coins" | "walletAddress"> & Readonly<{ canSubmit: () => boolean }>,
): Promise<QuickSwapOutcome> {
  if (!kit?.signedIn || !input.canSubmit()) return { kind: "fallback" };
  warmTrade(); // Load the sender alongside the quote even for a tap without hover.
  const selling = request.side === "sell";
  try {
    const answer = await kit.quote(request);
    const failure = { kind: "failed", message: selling ? NOT_SOLD : NOT_SENT } as const;
    if (answer.status !== "ok") return failure;
    const refused = sealRefusalLine(answer.quote, input.coins.in.symbol);
    if (refused) return { kind: "failed", message: refused };
    if (!usableOffer(answer.quote, request)) return failure;
    if (!input.canSubmit()) return { kind: "fallback" };
    const requote = async () => {
      const again = await kit.quote(request);
      return again.status === "ok" && usableOffer(again.quote, request) ? again.quote : null;
    };
    // One tap has no form to say "check first": a trade Sui does not show yet stays "sent", never "failed", so nobody buys twice.
    const result = await kit.send({ ...input, quote: answer.quote, requote, receiptToast: "caller", trackPending: true });
    if (result.status === "fee_required") return { kind: "fallback" };
    if (result.status === "refused") return { kind: result.code === "rejected" ? "cancelled" : "failed", message: shortMessage(result.message) };
    return result.status === "pending"
      ? { kind: "ok", sent: true, digest: result.digest, recheck: result.recheck }
      : { kind: "ok", sent: false, digest: result.digest, ...(selling && soldFor(result.filled, input.coins.out)) };
  } catch {
    return { kind: "failed", message: `Couldn’t check the ${selling ? "sale" : "buy"}. See your activity before trying again.`, unsure: true };
  }
}

function soldFor(filled: string | null | undefined, out: Parameters<typeof receivedText>[1]): Readonly<{ received?: string }> {
  return filled ? { received: receivedText(filled, out) } : {};
}

/** What a sale brought in, as short as a balance: "1.2 USDC". */
export function receivedText(atoms: string, { symbol, decimals }: Readonly<{ symbol: string; decimals: number }>): string {
  return `${headerToken(atoms, decimals)} ${symbol}`;
}

function usableOffer(quote: SocialTradeQuote, request: SocialTradeQuoteRequest): boolean {
  return isOffered(quote, Date.now()) && !quote.offer_refused
    && quote.side === request.side
    && quote.amount_in === request.amount_in
    && quote.slippage_bps === request.slippage_bps
    && normalizeStructTag(quote.in_coin) === normalizeStructTag(request.in_coin)
    && normalizeStructTag(quote.out_coin) === normalizeStructTag(request.out_coin);
}
