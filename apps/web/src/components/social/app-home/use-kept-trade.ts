import { useState } from "react";

import { homeCoinKey } from "../coin-home/home-model";
import type { HomeTickerTrade, HomeTradeHistory } from "./use-home-board";

/**
 * The newest ticker trade, kept after its timer runs out (`latestTrade` goes null then). Held above the tabs,
 * so a tab switch keeps it too. A wallet or venue that arrives after the timer still reaches it: the history
 * records them per trade in `seen` (a verified fill's venue replaces an earlier one), and recording one re-renders
 * the screen. Fees and a refined amount are not in `seen`, so they stop at the timer.
 */
export function useKeptTrade({ latestTrade, seen }: Pick<HomeTradeHistory, "latestTrade" | "seen">): HomeTickerTrade | null {
  const [kept, setKept] = useState(latestTrade);
  // `latestTrade` is history state, so this runs once per new or refined trade, not on every render.
  if (latestTrade && latestTrade !== kept) setKept(latestTrade);
  if (latestTrade || !kept) return latestTrade;
  const late = seen.get(`${homeCoinKey(kept.coin)}:${kept.side}:${kept.id}`);
  return late ? { ...kept, actor: kept.actor ?? late.actor, venue: late.venue ?? kept.venue } : kept;
}
