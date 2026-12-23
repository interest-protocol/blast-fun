"use client";

import { useSyncExternalStore } from "react";

import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { sameCoin } from "./aftermath-orders.ts";

/**
 * The coin page's live market cap lives with the chart's supply and currency,
 * and the trade ticket sits in another subtree (the rail or the phone sheet).
 * The page publishes each coin's figures here and the ticket reads them, so
 * both show one cap. The ticket publishes its signer the same way, so the
 * orders card beside the position can sign a cancel without its own wallet.
 */
/** `quote` is the coin the page's own ticket pays with; `quotePerToken` and `quoteUsd` are in it. */
export type MarketFigures = Readonly<{ observed: number; cap: number; quotePerToken: number; quoteUsd: number | null; quote: OrderQuote }>;
export type OrderQuote = Readonly<{ coinType: string; symbol: string; decimals: number }>;

type State = Readonly<{ markets: ReadonlyMap<string, MarketFigures>; signer: LaunchpadSigner | null }>;

let state: State = { markets: new Map(), signer: null };
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function publishMarket(coinType: string, figures: MarketFigures | null): void {
  const current = state.markets.get(coinType);
  if (figures === null ? current === undefined : current && current.cap === figures.cap && current.quotePerToken === figures.quotePerToken && current.quoteUsd === figures.quoteUsd && current.quote.coinType === figures.quote.coinType) return;
  const markets = new Map(state.markets);
  if (figures === null) markets.delete(coinType);
  else markets.set(coinType, figures);
  set({ ...state, markets });
}

export function publishSigner(signer: LaunchpadSigner | null): void {
  if (state.signer !== signer) set({ ...state, signer });
}

export function useMarketFigures(coinType: string | null | undefined): MarketFigures | null {
  return useSyncExternalStore(subscribe, () => (coinType ? state.markets.get(coinType) ?? null : null), () => null);
}

/** The coin page's figures for an order priced in the page's own quote coin; null anywhere else. */
export function usePageMarket(coinType: string, quoteType: string): MarketFigures | null {
  const live = useMarketFigures(coinType);
  return live && sameCoin(live.quote.coinType, quoteType) ? live : null;
}

export function useOrderSigner(): LaunchpadSigner | null {
  return useSyncExternalStore(subscribe, () => state.signer, () => null);
}
