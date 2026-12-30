"use client";

import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { CoinTradeVisibility, onTradeModeRequest, takeTradeModeRequest } from "#web/components/blast-ui/blocks/coin/coin-trade-visibility.ts";
import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useOptionalLaunchpadSigners } from "../../transaction/LaunchpadSignerProvider.tsx";
import { useCoinTradeWallet } from "../CoinTradeSignerProvider.tsx";
import { sameCoin } from "./aftermath-orders.ts";
import type { OrderMarket, OrderSide } from "./order-math.ts";
import { publishSigner, useTicketMarket } from "./order-store.ts";

export type TicketMode = "market" | "limit" | "dca";
const MODES = ["market", "limit", "dca"] as const;
const NAMES = { market: "Market", limit: "Limit", dca: "DCA" } as const;

/** The row itself: names only, people know what they mean (Jose, 2026-12-24). The card that is still loading draws it too, so it stands there from the first frame. On a phone it stands beside Buy and Sell, as the same control. */
export function OrderModeTabs({ mode, onMode, locked }: Readonly<{ mode: TicketMode; onMode: (mode: TicketMode) => void; locked?: boolean }>) {
  const phone = usePhoneLayout();
  if (phone) return <SegTabs aria-label="Order type" className={toolbar.control} value={mode} onValueChange={onMode}
    items={MODES.map((value) => ({ value, label: NAMES[value], disabled: locked && value !== mode }))} />;
  return <UnderlineTabs label="Order type" tabs={MODES} tab={mode} names={NAMES} locked={locked} onTab={onMode} />;
}

type TradedAsset = Readonly<{ symbol: string; decimals: number; coinType?: string; quote: Readonly<{ coinType: string; symbol: string; decimals: number }> }>;

/**
 * Market · Limit · DCA under Buy and Sell, on every coin page that publishes a
 * live market cap, so the card looks the same on every coin. Orders trade the
 * coin against the quote its own ticket pays with (owner rule 2026-12-17): a
 * curve priced in ONE places ONE → coin, so Aftermath's keeper fills it through
 * the curve itself, never through a thin SUI pool.
 *
 * While the wallet signs an order, its tab, side and market stay: a press elsewhere on the page that
 * asks for the other side shows once the wallet has answered.
 *
 * `onOrder`: Limit or DCA took the market ticket's place, so a trade that was pressed there and still waits must not go.
 */
export function useOrderTabs(asset: TradedAsset | null, known: Readonly<{ coinType?: string | null }> | null | undefined, direction: OrderSide, setDirection: (side: OrderSide) => void, onOrder: () => void) {
  const coinType = asset?.coinType ?? known?.coinType ?? null;
  const figures = useTicketMarket(coinType);
  const [mode, setMode] = useState<TicketMode>(() => takeTradeModeRequest()?.mode ?? "market");
  const [held, setHeld] = useState<Readonly<{ market: OrderMarket; side: OrderSide }> | null>(null);
  const placed = held !== null;
  useEffect(() => onTradeModeRequest((request) => {
    takeTradeModeRequest();
    if (placed) return;
    setMode(request.mode);
    setDirection(request.side);
  }), [placed, setDirection]);
  const signers = usePublishedSigner(asset !== null);
  // The page's cap is read in its own quote, so the ticket must pay in that same coin; with no wallet session above, nothing could sign.
  const live: OrderMarket | null = signers && asset && coinType && figures && sameCoin(figures.quote.coinType, asset.quote.coinType)
    ? { coinType, symbol: asset.symbol, decimals: asset.decimals, quoteType: figures.quote.coinType, quoteSymbol: figures.quote.symbol, quoteDecimals: figures.quote.decimals, poolKey: figures.poolKey, cap: figures.cap, quotePerToken: figures.quotePerToken, quoteUsd: figures.quoteUsd, late: figures.late }
    : null;
  const market = held?.market ?? live;
  const side = held?.side ?? direction;
  // A coin whose live price is gone takes the ticket away once the wallet has answered.
  const watched = useWatched(side === direction && live !== null);
  const hold = (next: OrderMarket | null) => setHeld(next && { market: next, side });
  const shown = market ? mode : "market";
  const forget = useEffectEvent(onOrder);
  // Before a price that lands next can send it.
  useLayoutEffect(() => {
    if (shown !== "market") forget();
  }, [shown]);
  const tabs = market && <OrderModeTabs mode={mode} locked={placed} onMode={setMode} />;
  return { mode: shown, market, side, tabs, locked: placed, placing: { hold, watched } } as const;
}

/** Whether the ticket is still in front of the trader when the wallet answers: mounted, its sheet open, on the side they want. */
function useWatched(current: boolean): () => boolean {
  const open = useContext(CoinTradeVisibility);
  const watched = useRef(false);
  useEffect(() => {
    watched.current = open && current;
    return () => { watched.current = false; };
  }, [open, current]);
  return () => watched.current;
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
