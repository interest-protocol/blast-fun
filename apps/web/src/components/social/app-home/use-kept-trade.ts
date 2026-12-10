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
  const { setTrade, guard } = history;
  // The kept copy runs the tape's own guard, so the viewer's own trade is no more kept here than it is shown there.
  const both = useCallback<typeof setTrade>((next) => {
    setTrade(next);
    setKept((current) => guard(current, typeof next === "function" ? next(current) : next));
  }, [setTrade, guard]);
  return { history: { ...history, setTrade: both }, kept: guard(kept, kept) };
}
