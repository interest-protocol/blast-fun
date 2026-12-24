import { walletCoinKey } from "@blast/core/lib/sui/coin-types.ts";
import type { AnswerPart, AssistantCoin } from "@blast/core/modules/assistant/contract.ts";
import { parseCoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";

import type { TradeAction } from "#web/components/social/coins/swap-model.ts";

export type TradePart = Extract<AnswerPart, { kind: "trade" }>;

/** The coin's whole type, or null for one the website has no page or trade for: it knows coins on Sui only. */
export function suiCoinType({ network, id }: AssistantCoin): string | null {
  const key = network === "sui:mainnet" ? parseCoinPageKey(id) : null;
  return key?.kind === "coin-type" ? key.coinType : null;
}

/** The coins a buy can start in, with the amounts the form takes in each. The names are ours, so the button never repeats a made-up one. */
const PAY: Readonly<Record<string, Readonly<{ symbol: string; amount: RegExp }>>> = {
  sui: { symbol: "SUI", amount: /^\d{1,12}(\.\d{1,9})?$/ },
  usdc: { symbol: "USDC", amount: /^\d{1,12}(\.\d{1,6})?$/ },
};

/** The part of the wish the trade form can open with. It holds no amount for a sale, nor a share of a balance. */
export function wishedPayment({ side, coin, amount }: TradePart): Pick<TradeAction, "amount" | "payKey"> {
  if (side === "sell" || amount.kind !== "exact") return {};
  const payKey = walletCoinKey(suiCoinType(amount.coin) ?? "");
  // A coin is not bought with itself.
  if (payKey === walletCoinKey(suiCoinType(coin) ?? "")) return {};
  if (!PAY[payKey]?.amount.test(amount.value) || Number(amount.value) === 0) return {};
  return { amount: amount.value, payKey };
}

/** The button says only what the form will hold: "Buy JOEY for 5 SUI", or "Sell JOEY". */
export function wishLabel(part: TradePart): string {
  const { amount, payKey } = wishedPayment(part);
  const act = `${part.side === "buy" ? "Buy" : "Sell"} ${part.symbol}`;
  return amount && payKey ? `${act} for ${amount} ${PAY[payKey]?.symbol}` : act;
}
