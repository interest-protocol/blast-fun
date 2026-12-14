"use client";

import { createContext, useContext, useLayoutEffect, useRef } from "react";

/** A retained coin-page trade panel may be mounted while its mobile sheet is closed. */
export const CoinTradeVisibility = createContext(true);

export type TradeSideRequest = Readonly<{ side: "buy" | "sell" }>;
export const CoinTradeRequest = createContext<TradeSideRequest | null>(null);

/** Apply a dock press once, even when the form mounts late. Manual changes then belong to the trader. */
export function useTradeSideRequest(select: (side: TradeSideRequest["side"]) => void) {
  const request = useContext(CoinTradeRequest);
  const applied = useRef<TradeSideRequest | null>(null);
  useLayoutEffect(() => {
    if (!request || applied.current === request) return;
    applied.current = request;
    select(request.side);
  }, [request, select]);
}
