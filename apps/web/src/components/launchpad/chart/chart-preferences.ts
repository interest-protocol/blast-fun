import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { CHART_CONTROLS_COOKIE, CHART_RANGES, LIVE_CHART_INTERVALS, chartSearch, fitControls, linkedInterval, linkedRange, preferredChartControls, quietRange, rangeInterval, type ChartCandlePage, type ChartControls } from "./chart-model";

import { listOriginHistoryState } from "#web/components/blast-ui/list-restoration.ts";

type Preference = "controls" | "unit" | "wallet-tags" | "following" | "dev-trades" | "large-trades" | "smart-money" | "trader-marks" | "average-levels"
  | "min-trade" | "own-trades" | "key-ath" | "key-graduation" | "phone-key-graduation" | "key-entry" | "key-orders" | "overlays" | "indicators";
export type ShownPreference = Extract<Preference, "overlays" | "own-trades" | "key-ath" | "key-graduation" | "phone-key-graduation" | "key-entry" | "key-orders">;

function snapshot(name: Preference): string {
  try {
    return window.localStorage.getItem(`blast.coin-chart.${name}`) ?? "";
  } catch {
    return "";
  }
}

const noSubscription = () => () => {};
const serverSnapshot = () => null;

export function useChartPreference(name: Preference) {
  const [readInitial] = useState(() => {
    let saved: string | undefined;
    // A choice in another tab applies when a new chart opens.
    return () => {
      if (saved === undefined) saved = snapshot(name);
      return saved;
    };
  });
  return useSyncExternalStore(noSubscription, readInitial, serverSnapshot);
}

export function saveChartPreference(name: Preference, value: string): void {
  try {
    window.localStorage.setItem(`blast.coin-chart.${name}`, value);
  } catch {
    // The current choice still holds when storage is disabled.
  }
}

function saveChartControlsCookie(value: string): void {
  const saved = new URLSearchParams(value);
  const fields = new URLSearchParams();
  for (const key of ["interval", "range", ...CHART_RANGES.map(range => `interval.${range}`)]) {
    const field = saved.get(key);
    if (field && field.length <= 3 && saved.getAll(key).length === 1) fields.set(key, field);
  }
  try {
    document.cookie = `${CHART_CONTROLS_COOKIE}=${encodeURIComponent(fields.toString())}; Path=/coin; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  } catch {
    // The URL and local preference still work when cookies are disabled.
  }
}

export function saveChartControls(current: ChartControls, next: ChartControls, byRange = true): void {
  const fields = new URLSearchParams(snapshot("controls"));
  const savedRange = fields.get("range");
  if (next.range !== current.range) fields.set("range", next.range);
  if (byRange) {
    const legacy = fields.get("interval");
    if (legacy && savedRange && !fields.has(`interval.${savedRange}`)) fields.set(`interval.${savedRange}`, legacy);
    fields.delete("interval");
    if (next.range === current.range) fields.set(`interval.${next.range}`, next.interval);
  } else if (next.range === current.range && next.interval !== current.interval) fields.set("interval", next.interval);
  const value = fields.toString();
  saveChartPreference("controls", value);
  saveChartControlsCookie(value);
}

function entryControls(saved: string, search: string, initial: ChartControls, live: boolean, livePreset: boolean) {
  const preferred = preferredChartControls(saved, search, initial, live, livePreset);
  return live && initial.range === "all" && preferred.range === "all" && !linkedInterval(search) ? initial : preferred;
}

export function useCoinChartControls(compact: boolean | undefined, initialControls: ChartControls, live = true, livePreset = live, seeded = false, autoAll?: () => ChartControls["interval"]) {
  const saved = useChartPreference("controls");
  useEffect(() => {
    if (compact && saved) saveChartControlsCookie(saved);
  }, [compact, saved]);
  const ready = seeded || !compact || saved !== null;
  // A seeded chart keeps the controls it opened on: a later server render (a refresh reads no chart) cannot move it.
  const [entry] = useState(initialControls);
  const { interval: initialInterval, range: initialRange } = seeded ? entry : initialControls;
  const preferred = useMemo(
    () => {
      const initial = { interval: initialInterval, range: initialRange };
      // A legacy local-only choice is mirrored for the next entry. Keep the current server plot intact.
      // An empty store still leaves the link's own controls to honor.
      return !seeded && compact && saved !== null && typeof window !== "undefined"
        ? entryControls(saved, window.location.search, initial, live, livePreset)
        : initial;
    },
    [seeded, compact, saved, initialInterval, initialRange, live, livePreset],
  );
  const [selected, setControls] = useState<ChartControls | null>(null);
  const controls = !livePreset && selected?.range === "live" ? preferred : selected ?? preferred;
  const overrides = useRef(new Map<ChartControls["range"], ChartControls["interval"]>());
  function resolve(choice: ChartControls, remember: boolean, exact = false): ChartControls {
    let next = choice;
    // An interval the viewer picked on its own button is taken as given, even when it also changes the range (Live to all history).
    if (exact) return fitControls(choice);
    if (!live && choice.range === "all" && controls.range !== "all" && remember) {
      return { ...choice, interval: overrides.current.get("all") ?? choice.interval };
    }
    if (live && choice.range !== controls.range) {
      const fields = new URLSearchParams(snapshot("controls"));
      const savedInterval = fields.get(`interval.${choice.range}`) ?? (fields.get("range") === choice.range ? fields.get("interval") : null);
      const fallback = choice.range === "all" ? autoAll?.() ?? rangeInterval(choice.range) : rangeInterval(choice.range);
      const interval = LIVE_CHART_INTERVALS.find(item => item === savedInterval);
      // An automatic step keeps the interval a link names.
      const linked = remember ? undefined : linkedInterval(window.location.search);
      next = fitControls({ ...choice, interval: linked ?? overrides.current.get(choice.range) ?? interval ?? fallback });
    }
    return next;
  }
  function commit(choice: ChartControls, remember = true, displayed = controls, exact = false): ChartControls {
    // Launch should return to this coin's visible overview, which can be coarser than
    // the underlying read. Keep that fit local to the visit, out of shared preferences.
    if (remember && displayed.range === "all" && choice.range !== "all") overrides.current.set("all", displayed.interval);
    const next = resolve(choice, remember, remember && exact);
    if (remember && live && next.range === controls.range && next.range !== "live") overrides.current.set(next.range, next.interval);
    if (remember && compact && next.range !== "live") saveChartControls(displayed, next, live);
    setControls(next);
    // An automatic step is not the viewer's choice: it stays out of the URL, so a reload or a shared link decides again.
    if (!remember) return next;
    const url = new URL(window.location.href);
    for (const [key, value] of new URLSearchParams(chartSearch(next))) url.searchParams.set(key, value);
    // The chart controls change the URL within the same coin entry.
    window.history.replaceState({ ...listOriginHistoryState(), blastListContent: window.history.state?.blastListContent }, "", url);
    return next;
  }
  // Legacy pools restore one fixed interval. Native Launch adapts its saved starting point.
  const chosen = (typeof window !== "undefined" && linkedInterval(window.location.search) !== undefined)
    || (!live && initialRange !== "all" && linkedInterval(saved ?? "") !== undefined);
  return { controls, ready, commit, chosen, resolveAuto: (choice: ChartControls) => resolve(choice, false), applyAuto: setControls };
}

type EntryRead = Section<Pick<ChartCandlePage, "candles">>;

/**
 * A visit's one automatic step onto all history: a saved range this coin barely traded in (`quietRange`), as the
 * server decides on a first load. `step` waits while any pool read failed or is stale, then decides once; `picked`
 * spends it, so the viewer's own pick is never stepped away from. A linked range always stays.
 */
export function useEntryRange() {
  const checked = useRef(false);
  return {
    picked: () => { checked.current = true; },
    step: (controls: ChartControls, reads: readonly EntryRead[]): ChartControls | null => {
      if (checked.current || reads.some(read => read.state === "unavailable" || read.state === "stale")) return null;
      checked.current = true;
      const search = window.location.search;
      if (linkedRange(search) || !quietRange(controls, reads, Date.now())) return null;
      return fitControls({ range: "all", interval: linkedInterval(search) ?? rangeInterval("all") });
    },
  };
}
