import type { PayCoin } from "../../../kit/icons-coin.tsx";
import type { QuickBuyTip } from "../../../kit/QuickBuy.tsx";
import type { QuickSellControl } from "../portfolio/PortfolioSell.tsx";

/** The one-tap trade of the coin a thesis or a trade is about. */
export type PostTrading = Readonly<{
  /** Null hides it (no route to buy, or the pay coin's own). */
  quickBuy: Readonly<{ label: string; busy: boolean; amount?: string; coin?: PayCoin; routed?: boolean; disabled?: boolean; signs?: boolean; tip?: QuickBuyTip }> | null;
  /** For who holds the coin. */
  quickSell?: QuickSellControl;
}>;
