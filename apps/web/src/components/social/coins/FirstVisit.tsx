"use client";

import type { QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { busyTape, opensOnSeconds, type ChartCandlePage, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { warmPoolCandles } from "./pool-candles.ts";

type Visit = Readonly<{ firstVisit: boolean; launchedMs?: number }>;
const VisitContext = createContext<Visit | null>(null);

/**
 * Opens the pool chart inside on 1 second candles while the viewer has picked none, and on the chart's own controls where
 * the pool is quiet. `firstVisit` is the server's word that they picked none, until this browser's own choices are read.
 */
export function FirstVisit({ firstVisit = false, launchedMs, children }: Readonly<{ firstVisit?: boolean; launchedMs?: number; children: ReactNode }>) {
  const [visit] = useState({ firstVisit, launchedMs });
  return <VisitContext value={visit}>{children}</VisitContext>;
}

/** What `useCoinChartControls` takes: undefined for a chart that opens on its own controls. */
export function useOpening() {
  const visit = useContext(VisitContext);
  return visit ? { seconds: visit.firstVisit } : undefined;
}

/**
 * On a first visit the pool's newest trades say whether 1 second candles suit it. `waits`: they have not yet, or the chart
 * is `holding` for its own reason, so nothing is drawn. Its history is on its way too, so a quiet pool waits no longer.
 */
export function useFirstVisit(client: QueryClient, poolKey: string, first: boolean, quiet: ChartControls, holding: boolean) {
  const launchedMs = useContext(VisitContext)?.launchedMs;
  const [settled, setSettled] = useState<string>();
  const [fresh] = useState(() => opensOnSeconds(launchedMs, 0, Date.now()));
  const deciding = first && settled !== poolKey && !fresh;
  const { interval, range } = quiet;
  useEffect(() => { if (deciding) warmPoolCandles(client, poolKey, { interval, range }); }, [deciding, client, poolKey, interval, range]);
  /** Settles it on the first answer. True when the chart leaves for its history, which may answer even when the trades did not. */
  function leaves(section: Section<ChartCandlePage>): boolean {
    if (!deciding) return false;
    setSettled(poolKey);
    const answered = section.state === "available" || section.state === "stale";
    return !answered || !busyTape(section.data.liveTrades ?? [], section.provenance.timestampMs);
  }
  return { waits: holding || deciding, leaves };
}
