"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

type LiveScreenValue = Readonly<{ enabled: boolean; listening: boolean; addListener: (delta: number) => void }>;

const LiveScreenContext = createContext<LiveScreenValue>({ enabled: false, listening: false, addListener: () => {} });

/**
 * Turns on the coin page's live screen (`BLAST_LIVE_SCREEN_ENABLED`): the page loads once, then its
 * numbers and lists follow the tab's market stream, with timed reads only while the stream is not listening.
 */
export function LiveScreen({ enabled, children }: Readonly<{ enabled: boolean; children: ReactNode }>) {
  /*
   * A count of who is listening, not a flag for whoever reported last.
   *
   * As a flag, the second caller to mount owned it: when either one unmounted it cleared the flag
   * for both, and the page fell back to the 15 s read pace while its stream was still live -- four
   * times the origin requests, with nothing wrong on screen to say so. That made "exactly one
   * reporter per page" a rule held in people's heads, which the coin page broke the first time a
   * second panel wanted the stream. A count means each caller answers only for itself.
   */
  const [listeners, setListeners] = useState(0);
  const addListener = useCallback((delta: number) => setListeners((count) => count + delta), []);
  const value = useMemo(() => ({ enabled, listening: enabled && listeners > 0, addListener }), [enabled, listeners, addListener]);
  return <LiveScreenContext value={value}>{children}</LiveScreenContext>;
}

/** Whether the live screen is on for this page. */
export function useLiveScreen(): boolean {
  return use(LiveScreenContext).enabled;
}

/**
 * Whether the screen's stream is live, so timed page and market reads can rest. The stream sends
 * the coin's stats whenever they change, so a quiet coin with none yet is current too. False
 * whenever the stream drops, so those reads resume on their own.
 */
export function useLiveListening(): boolean {
  return use(LiveScreenContext).listening;
}

/**
 * Reports that this caller's stream is listening, for as long as it is (see `useLiveListening`).
 *
 * Holds one count while `listening` is true and gives it back on unmount or when it goes false, so
 * any number of callers may report and the page is listening while any of them is.
 */
export function useReportListening(listening: boolean): void {
  const { addListener } = use(LiveScreenContext);
  useEffect(() => {
    if (!listening) return;
    addListener(1);
    return () => addListener(-1);
  }, [listening, addListener]);
}
