"use client";

import { useCallback } from "react";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { kitToast, KitToastStrong } from "#web/components/blast-ui/kit/KitToast.tsx";

type ReceiptCoin = Readonly<{ coinType: string; symbol: string; iconUrl: string | null }>;

type Receipt = Readonly<{
  id: string;
  coin: ReceiptCoin;
  side: "buy" | "sell";
  status: "confirmed" | "pending";
  digest: string | null;
  paid?: string;
}>;

/** Home's compact receipt for a trade that reached submission. */
export function useTradeReceiptToast(buyPlacement: "top" | "default" = "default") {
  const { explorer } = useDevicePrefs();
  return useCallback(({ id, coin, side, status, digest, paid }: Receipt) => {
    const href = digest && explorerTransactionUrl(explorer, digest);
    const verb = side === "buy"
      ? status === "confirmed" ? "Bought" : "Buying"
      : status === "confirmed" ? "Sold" : "Selling";
    kitToast({
      icon: <CoinMark coin={{ ...coin, key: coin.coinType }} size={22} />,
      text: <>{verb} <KitToastStrong>{coin.symbol}</KitToastStrong>{paid && <> for {paid}</>}</>,
      num: paid !== undefined,
      action: href ? { label: "View", ariaLabel: "View transaction in explorer", href, target: "_blank" } : undefined,
    }, side === "buy" && buyPlacement === "top" ? { id, position: "top-center", lg: false } : { id });
  }, [buyPlacement, explorer]);
}
