import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { ChartControls } from "./chart-model.ts";
import { overviewInterval } from "./chart-overview.ts";

/** Both coin routes need the same opening fit without changing the fetch interval.
 * Freeze the entry times so stream updates cannot zoom a chart the user is reading. */
export function useChartOverview(inspected: RefObject<boolean>) {
  const host = useRef<HTMLDivElement>(null);
  const [overview, setOverview] = useState<ChartControls | null>(null);
  const opening = useRef<{ times: readonly number[]; model: ChartControls } | null>(null);
  const refit = useCallback(() => {
    const width = host.current?.clientWidth;
    if (!width || !opening.current || inspected.current) return;
    const { times, model } = opening.current;
    const interval = overviewInterval(times, model.interval, width);
    setOverview(previous => previous?.interval === interval ? previous : { range: "all", interval });
  }, [inspected]);
  useEffect(() => {
    if (!host.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(refit);
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [refit]);

  const fit = useCallback((times: readonly number[], model: ChartControls) => {
    opening.current = { times, model };
    refit();
  }, [refit]);

  function clear() {
    opening.current = null;
    setOverview(null);
  }

  return { host, overview, fit, clear };
}
