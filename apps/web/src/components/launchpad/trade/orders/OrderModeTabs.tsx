"use client";

import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { CoinTradeVisibility, onTradeModeRequest, takeTradeModeRequest } from "#web/components/blast-ui/blocks/coin/coin-trade-visibility.ts";
import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";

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
 * asks for the other side shows once the wallet has answered. `busy`: the market ticket is being signed or sent, and
 * keeps its place too.
 */
export function useOrderTabs(asset: TradedAsset | null, known: Readonly<{ coinType?: string | null }> | null | undefined, direction: OrderSide, setDirection: (side: OrderSide) => void, busy: boolean) {
  const coinType = asset?.coinType ?? known?.coinType ?? null;
  const figures = useTicketMarket(coinType);
  const [mode, setMode] = useState<TicketMode>(() => takeTradeModeRequest()?.mode ?? "market");
  const [held, setHeld] = useState<Readonly<{ market: OrderMarket; side: OrderSide }> | null>(null);
  const placed = held !== null;
  const locked = placed || busy;
  useEffect(() => onTradeModeRequest((request) => {
    takeTradeModeRequest();
    if (locked) return;
    setMode(request.mode);
    setDirection(request.side);
  }), [locked, setDirection]);
  const signers = usePublishedSigner(asset !== null);
  // The page's cap is read in its own quote, so the ticket must pay in that same coin; with no wallet session above, nothing could sign.
  const live: OrderMarket | null = signers && asset && coinType && figures && sameCoin(figures.quote.coinType, asset.quote.coinType)
    ? { coinType, symbol: asset.symbol, decimals: asset.decimals, quoteType: figures.quote.coinType, quoteSymbol: figures.quote.symbol, quoteDecimals: figures.quote.decimals, poolKey: figures.poolKey, cap: figures.cap, quotePerToken: figures.quotePerToken, quoteUsd: figures.quoteUsd, late: figures.late }
    : null;
  const market = held?.market ?? live;
  const side = held?.side ?? direction;
  // A coin whose live price is gone takes the ticket away once the wallet has answered.
  const visit = useVisit(side === direction && live !== null);
  const hold = (next: OrderMarket | null) => setHeld(next && { market: next, side });
  const tabs = market && <OrderModeTabs mode={mode} locked={locked} onMode={setMode} />;
  return { mode: market ? mode : "market", market, side, tabs, locked: placed, placing: { hold, visit } } as const;
}

const LEFT = AbortSignal.abort();

/**
 * One visit to the ticket: it lasts while the ticket is mounted, its sheet open, on the side the trader wants and with
 * the same wallet. Its signal ends with it, for good: a ticket opened again is another visit, so nothing pressed before
 * goes on. It has ended already while the ticket is not in front of the trader.
 */
function useVisit(current: boolean): () => AbortSignal {
  const open = useContext(CoinTradeVisibility);
  const wallet = useActiveWallet().wallet?.address;
  const visit = useRef(LEFT);
  useEffect(() => {
    if (!open || !current) return;
    const here = new AbortController();
    visit.current = here.signal;
    return () => here.abort();
  }, [open, current, wallet]);
  return () => visit.current;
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
