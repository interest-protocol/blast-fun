import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { decodeTradeAction } from "../../coins/swap-model.ts";
import { cashTradeCoin, type SwapOpen } from "./swap-dialog-model.ts";

/** Swap opened to buy the coin of an encoded trade; SUI is bought with USDC. */
export function swapToBuy(action: string | undefined): SwapOpen {
  const coin = decodeTradeAction(action)?.coin;
  if (!coin) return {};
  return coin.coin_type === SUI_COIN_TYPE ? { from: cashTradeCoin(USDC_COIN_TYPE), to: coin } : { to: coin };
}
