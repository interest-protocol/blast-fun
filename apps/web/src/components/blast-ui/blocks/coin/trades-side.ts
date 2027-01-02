"use client";

import { createContext, useMemo, useState, useSyncExternalStore } from "react";
import { stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { setShellPref, useShellPrefs } from "../../use-shell-prefs.ts";

/** Where the coin's trades are: a tab of the table under the chart, or a list of their own beside it. */
export type TradesSide = Readonly<{
  beside: boolean;
  /** The place beside the chart, while the trades are there. */
  slot: HTMLElement | null;
  move: (beside: boolean) => void;
}>;

/** Null where the page has no room for a list beside its chart. */
export const CoinTradesSide = createContext<TradesSide | null>(null);

const move = (beside: boolean) => setShellPref("tradesBeside", beside);

export function useTradesSide() {
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => true);
  const { tradesBeside } = useShellPrefs();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const beside = tradesBeside && !stacked;
  const side = useMemo(() => stacked ? null : { beside, slot, move }, [stacked, beside, slot]);
  return { side, setSlot };
}
