"use client";

import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";
import { savedListContent, saveListContent, useListContent } from "../../list-restoration.ts";

/**
 * A phone's table. Its tabs stand in the dock, over Buy and Sell; a tab slides its list up over the chart, under the
 * small header. The dock holds both, so nothing between them and the window can move or clip them.
 */
export type TableDock = Readonly<{
  /** The dock's place for the table; null where the table stays in the page. */
  place: HTMLElement | null;
  hold: (place: HTMLElement | null) => void;
  raised: boolean;
  /** The reader opened it: the browser's Back closes it again. */
  raise: () => void;
  /** A link led to something in it, so Back leaves the page as it does everywhere. */
  arrive: () => void;
  lower: () => void;
  /** Closes the table, if it is up, and brings the chart into view. */
  showChart: () => void;
}>;

export const CoinTableDock = createContext<TableDock | null>(null);

/** How the table came up: by a press, on a history entry of its own, or by the link that opened the page. */
type Up = false | "pressed" | "linked";
const KEPT = "coin-table";

function chartInView(focus: boolean) {
  const chart = document.querySelector("[data-coin-chart]");
  chart?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "instant" : "smooth" });
  if (focus) chart?.querySelector<HTMLElement>("[data-kline-plot]")?.focus({ preventScroll: true });
}

export function useTableDock(): TableDock {
  const [place, hold] = useState<HTMLElement | null>(null);
  const [up, setUp] = useState<Up>(false);
  const now = useRef<Readonly<{ place: HTMLElement | null; up: Up }>>({ place: null, up: false });
  useLayoutEffect(() => { now.current = { place, up }; }, [place, up]);
  // Back and Forward, a reload and a way back from another page: the entry says whether its table is up.
  useListContent<Up>(KEPT, up, setUp, { restoreOnMount: true });

  const raise = useCallback(() => {
    if (!now.current.place || now.current.up) return;
    saveListContent<Up>(KEPT, false);
    window.history.pushState(window.history.state, "");
    saveListContent<Up>(KEPT, "pressed");
    setUp("pressed");
  }, []);
  const arrive = useCallback(() => setUp(held => held || "linked"), []);
  const close = useCallback((after?: () => void) => {
    setUp(false);
    if (savedListContent<Up>(KEPT) !== "pressed") {
      saveListContent<Up>(KEPT, false);
      return after?.();
    }
    // The browser puts back the entry's own scroll after popstate, so what follows waits for the next frame.
    if (after) window.addEventListener("popstate", () => window.requestAnimationFrame(after), { once: true });
    window.history.back();
  }, []);
  const lower = useCallback(() => { if (now.current.up) close(); }, [close]);
  const showChart = useCallback(() => {
    if (now.current.place && now.current.up) close(() => chartInView(true));
    else chartInView(false);
  }, [close]);

  // While the table is up the small header (`CoinScrollHeader`) comes in for it, and what it covers takes no focus.
  const raised = up !== false;
  useEffect(() => {
    const page = place?.closest<HTMLElement>("[data-coin-page]");
    if (!page || !raised) return;
    const covered = [...page.querySelectorAll<HTMLElement>("[data-under-table]")];
    page.dataset.coinTable = "open";
    for (const part of covered) part.inert = true;
    return () => {
      delete page.dataset.coinTable;
      for (const part of covered) part.inert = false;
    };
  }, [place, raised]);
  return useMemo(() => ({ place, hold, raised, raise, arrive, lower, showChart }), [place, raised, raise, arrive, lower, showChart]);
}
