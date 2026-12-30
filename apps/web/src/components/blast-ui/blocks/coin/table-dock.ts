"use client";

import { createContext, useLayoutEffect, useMemo, useState } from "react";

/**
 * A phone's table. Its tabs stand in the dock, over Buy and Sell; a tab slides its list up over the chart, under the
 * small header. The dock holds both, so nothing between them and the window can move or clip them.
 */
export type TableDock = Readonly<{
  /** The dock's place for the table; null where the table stays in the page. */
  place: HTMLElement | null;
  hold: (place: HTMLElement | null) => void;
  raised: boolean;
  raise: (raised: boolean) => void;
}>;

export const CoinTableDock = createContext<TableDock | null>(null);

export function useTableDock(): TableDock {
  const [place, hold] = useState<HTMLElement | null>(null);
  const [raised, raise] = useState(false);
  // The page says so while the table is up: the small header (`CoinScrollHeader`) comes in for it.
  useLayoutEffect(() => {
    const page = place?.closest<HTMLElement>("[data-coin-page]");
    if (!page || !raised) return;
    page.dataset.coinTable = "open";
    return () => { delete page.dataset.coinTable; };
  }, [place, raised]);
  return useMemo(() => ({ place, hold, raised, raise }), [place, raised]);
}
