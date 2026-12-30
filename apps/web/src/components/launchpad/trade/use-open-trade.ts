import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import type { TradeDirection } from "./curve-adapter";
import { leftOpen, lookIsUnsure, onOpenTrade, type OpenTrade } from "./open-trade";

/** The wallet's last trade of this coin, while its end is not known. `checking`: Sui is asked, and the form waits. `unsure`: it may still go through. `both`: a buy and a sell may. */
export type LastTrade = Readonly<{ side: TradeDirection; now: "checking" | "unsure"; both?: true }>;

/** A trade of this side may still go through, so another one could be the second. */
const mayRepeat = (last: LastTrade | null, side: TradeDirection) => last?.now === "unsure" && (last.both === true || last.side === side);

/** The side a form of `side` warns about: its own first. */
export const openSide = (last: LastTrade, side: TradeDirection): TradeDirection => mayRepeat(last, side) ? side : last.side;

/**
 * While the last buy may still go through, a second one could pay twice: the first press only asks, on the button, and
 * the next one buys. Another amount or side asks again. The same for a sell.
 */
export function useRepeatedTrade(last: LastTrade | null, side: TradeDirection, amount: string) {
  const [asked, setAsked] = useState<string | null>(null);
  const terms = `${side} ${amount}`;
  const open = mayRepeat(last, side);
  const asking = open && asked === terms;
  return {
    /** What the button asks, or null. */
    question: asking ? `You may ${side} twice. Confirm ${side}` : null,
    /** Whether this press only asks. */
    asks: () => {
      const asks = open && !asking;
      setAsked(asks ? terms : null);
      return asks;
    },
  };
}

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
  if (!trades[0]) return null;
  const { side } = trades[0];
  return { side, now: "unsure", ...(trades.some((trade) => trade.side !== side) ? { both: true } : {}) };
}
