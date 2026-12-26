"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

/**
 * When the coin page opened. The fast re-read for missing trader stats (`statsRetrying`) runs for
 * the page's first minute, and every part of the page that reads the coin (the card, the chip beside
 * Buy, the share card) counts that minute from this one moment, so a part that mounts later (a
 * phone/desktop switch, the dock appearing) never restarts it and disagrees with the rest.
 */
const OpenedAt = createContext<number | null>(null);

export function CoinOpenedAtProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [openedAt] = useState(Date.now);
  return <OpenedAt.Provider value={openedAt}>{children}</OpenedAt.Provider>;
}

/** The page's opening moment; outside a coin page, the caller's own mount. */
export function useCoinOpenedAt(): number {
  const page = useContext(OpenedAt);
  const [own] = useState(Date.now);
  return page ?? own;
}
