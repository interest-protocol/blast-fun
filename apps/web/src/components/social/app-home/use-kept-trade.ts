import { useState } from "react";

import type { HomeTickerTrade } from "./use-home-board";

/**
 * The newest ticker trade, kept after its timer runs out (`latest` goes null then). Held above the tabs, so a
 * tab switch keeps it too.
 */
export function useKeptTrade(latest: HomeTickerTrade | null): HomeTickerTrade | null {
  const [kept, setKept] = useState(latest);
  // `latest` is history state, so this runs once per new or refined trade, not on every render.
  if (latest && latest !== kept) setKept(latest);
  return latest ?? kept;
}
