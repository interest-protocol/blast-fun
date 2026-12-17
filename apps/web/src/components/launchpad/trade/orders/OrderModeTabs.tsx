"use client";

import { useEffect, useState } from "react";

import { onTradeModeRequest, takeTradeModeRequest } from "#web/components/blast-ui/blocks/coin/coin-trade-visibility.ts";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";

import { useLaunchpadSigners } from "../../transaction/LaunchpadSignerProvider.tsx";
import { useCoinTradeWallet } from "../CoinTradeSignerProvider.tsx";
import { sameCoin, SUI_TYPE } from "./aftermath-orders.ts";
import type { OrderMarket } from "./order-math.ts";
import { publishSigner, useMarketFigures } from "./order-store.ts";

export type TicketMode = "market" | "limit" | "dca";
const MODES = ["market", "limit", "dca"] as const;
const NAMES = { market: "Market", limit: "Limit", dca: "DCA" } as const;

type TradedAsset = Readonly<{ symbol: string; decimals: number; coinType?: string; quote: Readonly<{ coinType: string; symbol: string; decimals: number }> }>;

/**
 * Market · Limit · DCA under Buy and Sell. Orders appear only on a SUI-quoted
 * coin whose page publishes a live market cap: Aftermath routes those curves
 * and pools from SUI, and a trigger needs the cap it is set against.
 */
export function useOrderTabs(asset: TradedAsset | null, known: Readonly<{ coinType?: string | null }> | null | undefined, setDirection: (side: "buy" | "sell") => void) {
  const coinType = asset?.coinType ?? known?.coinType ?? null;
  const figures = useMarketFigures(coinType);
  const [mode, setMode] = useState<TicketMode>(() => takeTradeModeRequest()?.mode ?? "market");
  useEffect(() => onTradeModeRequest((request) => {
    takeTradeModeRequest();
    setMode(request.mode);
    setDirection(request.side);
  }), [setDirection]);
  usePublishedSigner();
  const market: OrderMarket | null = asset && coinType && figures && sameCoin(asset.quote.coinType, SUI_TYPE)
    ? { coinType, symbol: asset.symbol, decimals: asset.decimals, quoteType: SUI_TYPE, quoteSymbol: asset.quote.symbol, quoteDecimals: asset.quote.decimals, ...figures }
    : null;
  const tabs = market && <UnderlineTabs label="Order type" tabs={MODES} tab={mode} names={NAMES} onTab={setMode} />;
  return { mode: market ? mode : "market", market, tabs } as const;
}

/** The orders card signs cancels with the ticket's wallet, so the ticket shares it while it is mounted. */
function usePublishedSigner() {
  const wallet = useCoinTradeWallet();
  const signers = useLaunchpadSigners();
  const identity = wallet?.identity ?? "";
  useEffect(() => {
    publishSigner(identity ? signers.current() : null);
    return () => publishSigner(null);
  }, [identity, signers]);
}
