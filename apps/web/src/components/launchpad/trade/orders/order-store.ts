"use client";

import { useEffect, useSyncExternalStore } from "react";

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
export type MarketFigures = Readonly<{ observed: number; poolKey: string; cap: number; quotePerToken: number; quoteUsd: number | null; quote: OrderQuote }>;
/**
 * `late`: the live price has dropped out and these are its last figures. `wrong`: the page's price that Sui
 * answered with another one; while the page still says it, Sui's stands in for it. `rateAt`:
 * when `quoteUsd` became what it is, on this device's clock.
 */
type PageMarket = MarketFigures & Readonly<{ late?: true; wrong?: number; rateAt: number }>;
export type OrderQuote = Readonly<{ coinType: string; symbol: string; decimals: number }>;

type State = Readonly<{ markets: ReadonlyMap<string, PageMarket>; signer: LaunchpadSigner | null }>;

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

export function publishMarket(coinType: string, read: MarketFigures | null): void {
  const current = state.markets.get(coinType);
  const rateAt = read && current?.quoteUsd === read.quoteUsd ? current.rateAt : Date.now();
  const figures: PageMarket | null = read && current?.wrong === read.quotePerToken && current.poolKey === read.poolKey
    ? { ...read, cap: read.cap * (current.quotePerToken / read.quotePerToken), quotePerToken: current.quotePerToken, wrong: current.wrong, rateAt }
    : read && { ...read, rateAt };
  if (figures === null ? current === undefined : current && !current.late && current.wrong === figures.wrong && current.poolKey === figures.poolKey && current.cap === figures.cap && current.quotePerToken === figures.quotePerToken && current.quoteUsd === figures.quoteUsd && current.quote.coinType === figures.quote.coinType) return;
  const markets = new Map(state.markets);
  if (figures === null) markets.delete(coinType);
  else markets.set(coinType, figures);
  set({ ...state, markets });
}

/**
 * Sui's own price for the pool the page charts, after an order found the one it was `read` at to be another. The ticket
 * works from it until the page has a new price, and each press asks Sui again. A page that has lost its price, or has
 * another one by now, keeps what it has. Returns the market cap the ticket then works from; null when it has none.
 */
export function correctMarket(read: PressedAt, quotePerToken: number, rate: Readonly<{ usd: number; ageMs: number }> | null): number | null {
  const current = state.markets.get(read.coinType);
  if (!current || current.late) return null;
  if (current.poolKey !== read.poolKey || current.quotePerToken !== read.quotePerToken) return current.cap;
  const cap = current.cap * (quotePerToken / current.quotePerToken) * (rate && current.quoteUsd ? rate.usd / current.quoteUsd : 1);
  set({ ...state, markets: new Map(state.markets).set(read.coinType, {
    ...current, cap, quotePerToken, wrong: current.wrong ?? current.quotePerToken, observed: Date.now(),
    ...(rate && { quoteUsd: rate.usd, rateAt: Date.now() - rate.ageMs }),
  }) });
  return cap;
}

/** The figures an order was pressed at. */
type PressedAt = Readonly<{ coinType: string } & Pick<MarketFigures, "poolKey" | "quotePerToken" | "quoteUsd">>;

/** How long the page has held the dollar rate an order was pressed at: a rate made since then is newer. None once the page has another. */
export function rateHeldMs({ coinType, quoteUsd }: PressedAt): number {
  const current = state.markets.get(coinType);
  return current && current.quoteUsd === quoteUsd ? Date.now() - current.rateAt : 0;
}

/** The page's dollar rate now, against the one an order was pressed at. */
export function rateSince({ coinType, quoteUsd }: PressedAt): number {
  const usd = state.markets.get(coinType)?.quoteUsd;
  return usd && quoteUsd ? usd / quoteUsd : 1;
}

/** The page's price dropped out. The figures leave the page, but a ticket someone is filling in stays up and waits for the next ones. */
export function pauseMarket(coinType: string): void {
  const current = state.markets.get(coinType);
  if (current && !current.late) set({ ...state, markets: new Map(state.markets).set(coinType, { ...current, late: true }) });
}

/** A coin's price as its page reads it: text, or null while unknown. */
export type MarketRead = Readonly<{
  coinType: string | null;
  /** The pool `capUsd` and `quotePerToken` were read from: where an order checks them before it is signed. */
  poolKey: string | null | undefined;
  /** The coin the page's market ticket pays with; orders trade against it too. */
  quote: Readonly<{ coinType: string | null | undefined; symbol: string; decimals: number }> | null;
  capUsd: string | null;
  /** Quote coins per coin, decimal-adjusted. */
  quotePerToken: string | null;
  quoteUsd: string | null;
}>;

/** Publishes the coin's figures while `enabled` and all of them are known, pauses them while one is missing, and takes them back when the page lets go of the coin. */
export function usePublishedMarket({ coinType, poolKey, quote, capUsd, quotePerToken, quoteUsd }: MarketRead, enabled: boolean): void {
  const cap = Number(capUsd);
  const perToken = Number(quotePerToken);
  const usd = quoteUsd === null ? null : Number(quoteUsd);
  const quoteType = quote?.coinType;
  const live = enabled && coinType !== null && Boolean(quoteType) && Boolean(poolKey) && cap > 0 && perToken > 0;
  const quoteSymbol = quote?.symbol ?? "";
  const quoteDecimals = quote?.decimals ?? 0;
  useEffect(() => {
    if (!coinType) return;
    if (live && quoteType && poolKey) publishMarket(coinType, { observed: Date.now(), poolKey, cap, quotePerToken: perToken, quoteUsd: usd !== null && usd > 0 ? usd : null, quote: { coinType: quoteType, symbol: quoteSymbol, decimals: quoteDecimals } });
    else pauseMarket(coinType);
  }, [coinType, live, poolKey, cap, perToken, usd, quoteType, quoteSymbol, quoteDecimals]);
  useEffect(() => () => { if (coinType) publishMarket(coinType, null); }, [coinType]);
}

export function publishSigner(signer: LaunchpadSigner | null): void {
  if (state.signer !== signer) set({ ...state, signer });
}

/** The coin's figures as they stand, outside a component. */
export const marketNow = (coinType: string): PageMarket | null => state.markets.get(coinType) ?? null;

/** What a ticket is filled in against: the live figures, or the last ones while the price is out (`late`), when nothing may be sent. */
export function useTicketMarket(coinType: string | null | undefined): PageMarket | null {
  return useSyncExternalStore(subscribe, () => (coinType ? marketNow(coinType) : null), () => null);
}

export function useMarketFigures(coinType: string | null | undefined): MarketFigures | null {
  const market = useTicketMarket(coinType);
  return market?.late ? null : market;
}

/** The coin page's figures for an order priced in the page's own quote coin; null anywhere else. */
export function usePageMarket(coinType: string, quoteType: string): MarketFigures | null {
  const live = useMarketFigures(coinType);
  return live && sameCoin(live.quote.coinType, quoteType) ? live : null;
}

export function useOrderSigner(): LaunchpadSigner | null {
  return useSyncExternalStore(subscribe, () => state.signer, () => null);
}
