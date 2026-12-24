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

/**
 * A press outside the ticket that opens it on an order type ("Set a limit" on the orders card). The
 * ticket may mount later (the phone sheet opens first), so the latest request waits until taken.
 */
export type TradeModeRequest = Readonly<{ mode: "limit" | "dca"; side: "buy" | "sell" }>;

let pendingMode: TradeModeRequest | null = null;
const modeListeners = new Set<(request: TradeModeRequest) => void>();

export function requestTradeMode(request: TradeModeRequest): void {
  pendingMode = request;
  for (const listener of modeListeners) listener(request);
}

/** Calls `listener` on each request; returns the unsubscribe, for an effect's cleanup. */
export function onTradeModeRequest(listener: (request: TradeModeRequest) => void): () => void {
  modeListeners.add(listener);
  return () => modeListeners.delete(listener);
}

/** The request no ticket has taken yet, cleared as it is read. */
export function takeTradeModeRequest(): TradeModeRequest | null {
  const request = pendingMode;
  pendingMode = null;
  return request;
}
