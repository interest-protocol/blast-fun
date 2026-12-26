import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { suiCoin, tradedCoin, usdcCoin, type SwapPair } from "../app-home/swap/swap-dialog-model.ts";
import type { WalletCoinView } from "../coins/coin-model.ts";
import type { KeptAmounts } from "../trade/kept-amounts.ts";
import type { TradeSide } from "./trade-page-model.ts";

/** The pair the Swap form opens on: a buy pays with what this coin was last paid with, else SUI. SUI itself trades against USDC. */
export function formPair(coin: WalletCoinView, side: TradeSide, amounts: KeptAmounts): SwapPair {
  const cash = coin.coinType === suiCoin().coinType ? usdcCoin() : suiCoin();
  return side === "sell" ? { pay: coin, get: cash } : { pay: amounts.at(coin.coinType, "buy").pay() ?? cash, get: coin };
}

/** What the page is on once the form changed its pair. */
export function pairOn(pair: SwapPair): Readonly<{ coin: WalletCoinView; type: string; side: TradeSide }> {
  const { coin, side } = tradedCoin(pair);
  return { coin, type: coinKey(coin.coinType) ?? coin.coinType, side };
}
