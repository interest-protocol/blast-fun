import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { TradeDirection } from "./curve-adapter";
import { leftOpen, lookIsUnsure, onOpenTrade, type OpenTrade } from "./open-trade";

/** The wallet's last trade of this coin, while its end is not known. `checking`: Sui is asked, and the form waits. `unsure`: it may still go through. */
export type LastTrade = Readonly<{ side: TradeDirection; now: "checking" | "unsure" }>;

const NONE = "[]";

/**
 * A trade whose form is gone or no longer waits: before a reload, in another tab, or in this one. It is looked for on
 * Sui, so nobody pays twice for one that landed. `look` starts that, or joins it; `onOver`: one is open no more.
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
  const text = useSyncExternalStore(onOpenTrade, () => address === null ? NONE : JSON.stringify(leftOpen({ launchId, address })), () => NONE);
  const trades = JSON.parse(text) as readonly OpenTrade[];
  const digests = trades.map(({ digest }) => digest).join(" ");
  // The one that is still looked for holds the button, whatever older one is open.
  const checking = useSyncExternalStore(onOpenTrade, () => trades.find(({ digest }) => !lookIsUnsure(digest))?.side ?? null, () => null);
  const start = useEffectEvent(look);
  const over = useEffectEvent(onOver);
  useEffect(() => {
    if (digests === "" || address === null) return undefined;
    start(address);
    return () => over();
  }, [digests, address]);
  if (checking) return { side: checking, now: "checking" };
  return trades[0] ? { side: trades[0].side, now: "unsure" } : null;
}
