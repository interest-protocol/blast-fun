"use client";

import { useEffect, useState } from "react";

import { onTradeModeRequest, takeTradeModeRequest } from "#web/components/blast-ui/blocks/coin/coin-trade-visibility.ts";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";

import { useOptionalLaunchpadSigners } from "../../transaction/LaunchpadSignerProvider.tsx";
import { useCoinTradeWallet } from "../CoinTradeSignerProvider.tsx";
import { sameCoin } from "./aftermath-orders.ts";
import type { OrderMarket } from "./order-math.ts";
import { publishSigner, useMarketFigures } from "./order-store.ts";

export type TicketMode = "market" | "limit" | "dca";
const MODES = ["market", "limit", "dca"] as const;
const NAMES = { market: "Market", limit: "Limit", dca: "DCA" } as const;

type TradedAsset = Readonly<{ symbol: string; decimals: number; coinType?: string; quote: Readonly<{ coinType: string; symbol: string; decimals: number }> }>;

/**
 * Market · Limit · DCA under Buy and Sell, on every coin page that publishes a
 * live market cap, so the card looks the same on every coin. Orders trade the
 * coin against the quote its own ticket pays with (owner rule 2026-12-17): a
 * curve priced in ONE places ONE → coin, so Aftermath's keeper fills it through
 * the curve itself, never through a thin SUI pool.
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
  const signers = usePublishedSigner(asset !== null);
  // The page's cap is read in its own quote, so the ticket must pay in that same coin; with no wallet session above, nothing could sign.
  const market: OrderMarket | null = signers && asset && coinType && figures && sameCoin(figures.quote.coinType, asset.quote.coinType)
    ? { coinType, symbol: asset.symbol, decimals: asset.decimals, quoteType: figures.quote.coinType, quoteSymbol: figures.quote.symbol, quoteDecimals: figures.quote.decimals, cap: figures.cap, quotePerToken: figures.quotePerToken, quoteUsd: figures.quoteUsd }
    : null;
  const tabs = market && <UnderlineTabs label="Order type" tabs={MODES} tab={mode} names={NAMES} onTab={setMode} />;
  return { mode: market ? mode : "market", market, tabs } as const;
}

/** The orders card signs cancels with the ticket's wallet, so the ticket shares it while it is mounted. */
function usePublishedSigner(enabled: boolean) {
  const wallet = useCoinTradeWallet();
  const signers = useOptionalLaunchpadSigners();
  const identity = wallet?.identity ?? "";
  useEffect(() => {
    // Only a ticket on a coin shares its wallet; Home's sheet and other swaps leave the coin page's alone.
    if (!enabled) return;
    publishSigner(identity && signers ? signers.current() : null);
    return () => publishSigner(null);
  }, [enabled, identity, signers]);
  return signers;
}
