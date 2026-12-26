import { useSyncExternalStore } from "react";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { currentWalletRead } from "./holder-pages.ts";

// Only expiry needs a render. A ticking wall clock would redraw every loaded row each second.
export function useWalletReadFresh(asOf: number | null | undefined) {
  const expiry = asOf == null ? 0 : asOf + PORTFOLIO_PRICE_MAX_AGE_MS;
  return useSyncExternalStore(notify => {
    const delay = expiry - Date.now();
    if (delay <= 0 || delay > PORTFOLIO_PRICE_MAX_AGE_MS) return () => {};
    const timer = window.setTimeout(notify, delay + 1);
    return () => window.clearTimeout(timer);
  }, () => currentWalletRead(asOf, Date.now(), PORTFOLIO_PRICE_MAX_AGE_MS), () => false);
}
