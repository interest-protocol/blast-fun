import { normalizeStructTag } from "@mysten/sui/utils";

import { SOCIAL_TRADE_BASE_COINS, type SocialTradeQuote, type SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";

import type { TradeKit, TradeSendInput, TradeSettlement } from "../trade/trade-kit";
import { isOffered } from "../trades/trade-quote-view";
import type { QuickPay } from "./app-home-model";
import type { RowBuy } from "./phone-home-model";
import type { SellJob } from "./portfolio/SellRunner";
import { homeSlippage, NOT_SENT, shortMessage, swapQuoteRequest } from "./quick-buy-model";

export const NOT_SOLD = "Couldn’t sell. Nothing was sent.";

export type QuickSwapOutcome =
  | Readonly<{ kind: "ok"; sent: boolean; digest: string | null; recheck?: () => Promise<TradeSettlement> }>
  | Readonly<{ kind: "failed"; message: string }>
  | Readonly<{ kind: "cancelled"; message: string }>
  | Readonly<{ kind: "fallback" }>;

export async function quickBuySwap(kit: TradeKit | null, buy: RowBuy, canSubmit: () => boolean, walletAddress?: string): Promise<QuickSwapOutcome> {
  const request = swapQuoteRequest(buy);
  if (!request) return { kind: "failed", message: NOT_SENT };
  const { coin } = buy.action;
  return quickSwap(kit, request, {
    canSubmit,
    walletAddress,
    coins: {
      in: { symbol: buy.pill.coin, decimals: buy.pay === "sui" ? 9 : 6 },
      out: { symbol: coin.symbol, decimals: coin.decimals, iconUrl: coin.icon_url },
    },
  });
}

export function quickSellSwap(kit: TradeKit | null, job: SellJob, pay: QuickPay): Promise<QuickSwapOutcome> {
  const { coin } = job;
  return quickSwap(kit, {
    in_coin: coin.coin_type,
    out_coin: SOCIAL_TRADE_BASE_COINS[pay],
    side: "sell",
    amount_in: job.atoms.toString(),
    slippage_bps: homeSlippage(job.slippageBps),
  }, {
    canSubmit: job.isCurrentViewer,
    walletAddress: job.walletAddress,
    trackPending: true,
    coins: {
      in: { symbol: coin.symbol, decimals: coin.decimals, iconUrl: coin.icon_url },
      out: pay === "sui" ? { symbol: "SUI", decimals: 9 } : { symbol: "USDC", decimals: 6 },
    },
  });
}

/** Quote and submit a routed quick trade. Curve trades have their own signing path. */
async function quickSwap(
  kit: TradeKit | null,
  request: SocialTradeQuoteRequest,
  input: Pick<TradeSendInput, "coins" | "trackPending" | "walletAddress"> & Readonly<{ canSubmit: () => boolean }>,
): Promise<QuickSwapOutcome> {
  if (!kit?.signedIn || !input.canSubmit()) return { kind: "fallback" };
  const selling = request.side === "sell";
  try {
    const answer = await kit.quote(request);
    const failure = { kind: "failed", message: selling ? NOT_SOLD : NOT_SENT } as const;
    if (answer.status !== "ok") return failure;
    if (answer.quote.offer_refused === "insufficient_balance") {
      return { kind: "failed", message: `Not enough ${input.coins.in.symbol}. Nothing was sent.` };
    }
    if (!usableOffer(answer.quote, request)) return failure;
    if (!input.canSubmit()) return { kind: "fallback" };
    const result = await kit.send({ ...input, quote: answer.quote, receiptToast: "caller" });
    if (result.status === "fee_required") return { kind: "fallback" };
    if (result.status === "refused") return { kind: result.code === "rejected" ? "cancelled" : "failed", message: shortMessage(result.message) };
    return result.status === "pending"
      ? { kind: "ok", sent: true, digest: result.digest, recheck: result.recheck }
      : { kind: "ok", sent: false, digest: result.digest };
  } catch {
    return { kind: "failed", message: `Couldn’t check the ${selling ? "sale" : "buy"}. See your activity before trying again.` };
  }
}

function usableOffer(quote: SocialTradeQuote, request: SocialTradeQuoteRequest): boolean {
  return isOffered(quote, Date.now()) && !quote.offer_refused
    && quote.side === request.side
    && quote.amount_in === request.amount_in
    && quote.slippage_bps === request.slippage_bps
    && normalizeStructTag(quote.in_coin) === normalizeStructTag(request.in_coin)
    && normalizeStructTag(quote.out_coin) === normalizeStructTag(request.out_coin);
}
