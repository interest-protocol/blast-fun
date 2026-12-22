"use client";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { encodeTradeAction } from "./swap-model.ts";

/** Buy on the page of a catalog coin Blast has no market for: the shell's trade dialog, with the coin chosen. */
export function BuyKnownCoin({ coinType, decimals, iconUrl, name, symbol }: Readonly<{ coinType: string; decimals: number; iconUrl: string; name: string; symbol: string }>) {
  const run = useShellActions();
  const coin = { coin_type: coinType, symbol, name, decimals, icon_url: iconUrl, usd_price: null, presale_id: null };
  // A Buy pays with USDC unless told otherwise, and USDC cannot buy itself.
  const pay = coinType === USDC_COIN_TYPE ? "sui" : "usdc";
  return <KitButton aria-haspopup="dialog" aria-label={`Buy ${symbol}`} onClick={() => run("openTrade", encodeTradeAction({ side: "buy", coin, pay }))} size="lg" variant="primary">Buy</KitButton>;
}
