"use client";

import { useCallback } from "react";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { KitToastStrong } from "#web/components/blast-ui/kit/KitToast.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";

import { claimOwnTrade } from "./own-trades.ts";

type ReceiptCoin = Readonly<{ coinType: string; symbol: string; iconUrl: string | null }>;

type Receipt = Readonly<{
  id: string;
  coin: ReceiptCoin;
  side: "buy" | "sell";
  status: "confirmed" | "pending";
  digest: string | null;
  paid?: string;
  top?: boolean;
}>;

/** Home's compact receipt for a trade that reached submission. */
export function useTradeReceiptToast() {
  const { explorer } = useDevicePrefs();
  return useCallback(({ id, coin, side, status, digest, paid, top }: Receipt) => {
    // This receipt is the trader's own proof of the trade, so the live tape leaves it to the receipt even
    // if the feed reports the fill without naming a wallet (`own-trades.ts`).
    claimOwnTrade(id, coin.coinType, side);
    const href = digest && explorerTransactionUrl(explorer, digest);
    const verb = side === "buy"
      ? status === "confirmed" ? "Bought" : "Buying"
      : status === "confirmed" ? "Sold" : "Selling";
    kitToast({
      icon: <span data-trade-receipt={status}><CoinMark coin={{ ...coin, key: coin.coinType }} size={22} /></span>,
      text: <>{verb} <KitToastStrong>{coin.symbol}</KitToastStrong>{paid && <> for {paid}</>}</>,
      num: paid !== undefined,
      action: href ? { label: "View", ariaLabel: "View transaction in explorer", href, target: "_blank" } : undefined,
    }, top ? { id, position: "top-center", lg: false } : { id });
  }, [explorer]);
}
