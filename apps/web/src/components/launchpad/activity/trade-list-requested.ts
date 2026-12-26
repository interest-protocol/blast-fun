"use client";

import { createContext, useContext, useSyncExternalStore } from "react";

/** `served`: what the server rendered with. The list hydrates after its tabs, which may have put the reader's tab back by then. */
type Requested = Readonly<{ now: boolean; served: boolean }>;

// Outside the coin tabs, a trade list always renders immediately.
export const TradeListRequested = createContext<Requested>({ now: true, served: true });

const noSubscription = () => () => undefined;

/** Whether the list draws its rows. Hydration repeats the server's answer, and the rows follow in the next render. */
export function useTradeListRequested(): boolean {
  const { now, served } = useContext(TradeListRequested);
  return useSyncExternalStore(noSubscription, () => now, () => served);
}
