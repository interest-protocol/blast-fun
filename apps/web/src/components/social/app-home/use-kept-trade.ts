import { useCallback, useState } from "react";

import { tapeTrade, type HomeTickerTrade, type HomeTradeHistory } from "./use-home-board";

/**
 * The newest ticker trade, kept after its timer runs out (the history's `latestTrade` goes null then). Held above
 * the tabs, so a tab switch keeps it too. The returned history is the one to hand to every board: each update a
 * board makes to the ticker trade (a new trade, a later wallet or venue, a corrected amount) also lands on the
 * kept copy, so a correction that arrives after the timer still shows.
 */
export function useKeptTrade(history: HomeTradeHistory): Readonly<{ history: HomeTradeHistory; kept: HomeTickerTrade | null }> {
  const [kept, setKept] = useState<HomeTickerTrade | null>(null);
  const { setTrade, mine } = history;
  // Judged the same way as the tape, and dropped the same way when the account loads late: the kept copy
  // has no timer, so a trade left here would otherwise outlast every chance to take it back.
  const [judged, setJudged] = useState(() => mine);
  if (judged !== mine) {
    setJudged(() => mine);
    if (mine(kept)) setKept(null);
  }
  const both = useCallback<typeof setTrade>((next) => {
    setTrade(next);
    setKept((current) => tapeTrade(mine, current, typeof next === "function" ? next(current) : next));
  }, [setTrade, mine]);
  return { history: { ...history, setTrade: both }, kept };
}
