"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * Whether the live feed behind these rows is actually delivering.
 *
 * A row's figures take turns in one slot, and that movement must stop the moment there is nothing
 * fresh behind it (HEAT-6, TRUE-3): a row still flipping over frozen numbers reads as a running
 * market when the market is simply unreachable.
 *
 * The board already works this out — `useHomeBoard` returns `live.health`, and `"live"` is the only
 * value that means trades are arriving. This carries that one boolean down to the rows, rather than
 * each row asking a health endpoint of its own, which would both be the wrong question (the backend
 * can answer healthy while the stream is down, and an offline browser is deliberately not counted
 * late) and put a query observer on every row of every lane.
 *
 * Catalog pages, fixtures and the examples render without a provider. The default is `true`, so
 * those keep rotating and a missing provider never silently freezes a real board.
 */
const FeedLiveContext = createContext(true);

export function FeedLive({ children, live }: Readonly<{ children: ReactNode; live: boolean }>) {
  return <FeedLiveContext.Provider value={live}>{children}</FeedLiveContext.Provider>;
}

export function useFeedLive(): boolean {
  return useContext(FeedLiveContext);
}
