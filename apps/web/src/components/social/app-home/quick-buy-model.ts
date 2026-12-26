/* What Home's one-tap trades ask for. */
import { SOCIAL_TRADE_BASE_COINS, SOCIAL_TRADE_MAX_SLIPPAGE_BPS, type SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";

import { payAtoms, type RowBuy } from "./phone-home-model.ts";

/** The words when a buy stops for a reason the trade path did not name. */
export const NOT_SENT = "Nothing was sent. Try again.";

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
