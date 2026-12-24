"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { encodeTradeAction } from "./swap-model.ts";

type BuyKnownCoinProps = Readonly<{ coinType: string; decimals: number; iconUrl: string; name: string; symbol: string }>;

/** Buy on the page of a catalog coin Blast has no market for: the shell's trade dialog, with the coin chosen. */
export function BuyKnownCoin({ coinType, decimals, iconUrl, name, symbol }: BuyKnownCoinProps) {
  const run = useShellActions();
  const coin = { coin_type: coinType, symbol, name, decimals, icon_url: iconUrl, usd_price: null, presale_id: null };
  return <KitButton aria-haspopup="dialog" aria-label={`Buy ${symbol}`} onClick={() => run("openTrade", encodeTradeAction({ side: "buy", coin }))} size="lg" variant="primary">Buy</KitButton>;
}
