"use client";

import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from "react";

/** A retained coin-page trade panel may be mounted while its mobile sheet is closed. */
export const CoinTradeVisibility = createContext(true);

/** An unsigned wallet handoff can reopen the retained ticket without issuing a new side request. */
export const CoinTradeResume = createContext<(() => void) | null>(null);

export type TradeSideRequest = Readonly<{ side: "buy" | "sell" }>;
export const CoinTradeRequest = createContext<TradeSideRequest | null>(null);

/** Apply a dock press once, even when the form mounts late. Manual changes then belong to the trader. */
export function useTradeSideRequest(select: ((side: TradeSideRequest["side"]) => void) | null, retained?: RefObject<TradeSideRequest | null>) {
  const request = useContext(CoinTradeRequest);
  const local = useRef<TradeSideRequest | null>(null);
  const applied = retained ?? local;
  useLayoutEffect(() => {
    if (!select || !request || applied.current === request) return;
    applied.current = request;
    select(request.side);
  }, [applied, request, select]);
}
