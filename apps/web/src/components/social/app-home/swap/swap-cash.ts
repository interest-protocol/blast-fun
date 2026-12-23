import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";

import { PUBLIC_PREFERRED_COINS } from "../../coins/coin-model.ts";

export const SUI_COIN = PUBLIC_PREFERRED_COINS.find((coin) => coin.coinType === SUI_COIN_TYPE)!;
export const USDC_COIN = PUBLIC_PREFERRED_COINS.find((coin) => coin.coinType === USDC_COIN_TYPE)!;

/** A cash row's coin (SUI or USDC by its type), as the Swap dialog takes it: the dialog fills in what you hold. */
export function cashTradeCoin(coinType: string): SocialTradeCoin {
  const coin = coinType === USDC_COIN.coinType ? USDC_COIN : SUI_COIN;
  return { coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: null, usd_price: null, presale_id: null };
}
