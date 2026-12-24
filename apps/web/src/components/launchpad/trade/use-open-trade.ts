import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { TradeDirection } from "./curve-adapter";
import { leftOpen, lookIsUnsure, onOpenTrade, parseOpenTrade } from "./open-trade";

/** The wallet's last trade of this coin, while its end is not known. `checking`: Sui is asked, and the form waits. `unsure`: it may still go through. */
export type LastTrade = Readonly<{ side: TradeDirection; now: "checking" | "unsure" }>;

/**
 * A trade whose form is gone or no longer waits: before a reload, in another tab, or in this one. It is looked for on
 * Sui, so nobody pays twice for one that landed. `look` starts that, or joins it; `onOver`: it is open no more.
 */
export function useOpenTrade({ launchId, wallet, here, look, onOver }: Readonly<{
  launchId: string;
  wallet: Readonly<{ address: string | null }> | null;
  /** Whether a form of the coin is here to say it. */
  here: boolean;
  look: (address: string) => void;
  onOver: () => void;
}>): LastTrade | null {
  const address = here && wallet ? wallet.address : null;
  const text = useSyncExternalStore(onOpenTrade, () => address === null ? null : leftOpen({ launchId, address }), () => null);
  const trade = parseOpenTrade(text);
  const unsure = useSyncExternalStore(onOpenTrade, () => trade !== null && lookIsUnsure(trade.digest), () => false);
  const start = useEffectEvent(look);
  const over = useEffectEvent(onOver);
  useEffect(() => {
    if (text === null || address === null) return undefined;
    start(address);
    return () => over();
  }, [text, address]);
  return trade === null ? null : { side: trade.side, now: unsure ? "unsure" : "checking" };
}
