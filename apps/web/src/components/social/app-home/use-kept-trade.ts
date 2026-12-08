import { useCallback, useState } from "react";

import type { HomeTickerTrade, HomeTradeHistory } from "./use-home-board";

/**
 * The newest ticker trade, kept after its timer runs out (the history's `latestTrade` goes null then). Held above
 * the tabs, so a tab switch keeps it too. The returned history is the one to hand to every board: each update a
 * board makes to the ticker trade (a new trade, a later wallet or venue, a corrected amount) also lands on the
 * kept copy, so a correction that arrives after the timer still shows.
 */
export function useKeptTrade(history: HomeTradeHistory): Readonly<{ history: HomeTradeHistory; kept: HomeTickerTrade | null }> {
  const [kept, setKept] = useState<HomeTickerTrade | null>(null);
  const { setTrade } = history;
  const both = useCallback<typeof setTrade>((next) => {
    setTrade(next);
    setKept(next);
  }, [setTrade]);
  return { history: { ...history, setTrade: both }, kept };
}
