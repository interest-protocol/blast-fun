import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { CHART_CONTROLS_COOKIE, COIN_CHOICES, CHART_RANGES, LIVE_CHART_INTERVALS, LIVE_CHART_CONTROLS, chartKey, chartSearch, choseAllInterval, choseNothing, coinChoice, coinChoices, fitControls, keepCoinChoice, linkedInterval, linkedRange, preferredChartControls, quietRange, rangeInterval, type ChartCandlePage, type ChartControls } from "./chart-model";

import { listOriginHistoryState } from "#web/components/blast-ui/list-restoration.ts";

type Preference = "controls" | "unit" | "wallet-tags" | "dev-trades" | "followed-trades" | "large-trades" | "smart-money"
  | "min-trade" | "own-trades" | "key-ath" | "key-graduation" | "phone-key-graduation" | "key-entry" | "key-orders" | "overlays" | "indicators" | "phone-indicators" | "indicator-settings" | "style" | "live-style" | "scale" | "phone-scale";
export type ShownPreference = Extract<Preference, "overlays" | "own-trades" | "key-ath" | "key-graduation" | "phone-key-graduation" | "key-entry" | "key-orders">;

/** What is stored now, another tab's choice included. */
export function savedPreference(name: Preference): string {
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
      if (saved === undefined) saved = savedPreference(name);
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
  for (const key of ["interval", "range", "seconds", ...CHART_RANGES.map(range => `interval.${range}`)]) {
    const field = saved.get(key);
    if (field && field.length <= 4 && saved.getAll(key).length === 1) fields.set(key, field);
  }
  for (const [key, choice] of coinChoices(saved).slice(-COIN_CHOICES)) fields.set(key, choice);
  try {
    document.cookie = `${CHART_CONTROLS_COOKIE}=${encodeURIComponent(fields.toString())}; Path=/coin; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  } catch {
    // The URL and local preference still work when cookies are disabled.
  }
}

/** Saves what the viewer pressed, as their latest choice and as this coin's own. `exact`: they pressed a candle size. */
export function saveChartControls(current: ChartControls, next: ChartControls, coin: string, exact = false): void {
  const fields = new URLSearchParams(savedPreference("controls"));
  // Keep the fitted history choice intact while moving between tokens in seconds.
  if (next.interval.endsWith("s")) {
    fields.set("seconds", next.interval);
  } else {
    fields.delete("seconds");
    saveHistoryChoice(fields, current, next, coin, exact);
  }
  const value = fields.toString();
  saveChartPreference("controls", value);
  saveChartControlsCookie(value);
}

function saveHistoryChoice(fields: URLSearchParams, current: ChartControls, next: ChartControls, coin: string, exact: boolean) {
  if (next.range === "live") return;
  const savedRange = fields.get("range");
  const pressedRange = next.range !== current.range || current.interval.endsWith("s");
  if (pressedRange) fields.set("range", next.range);
  const legacy = fields.get("interval");
  if (legacy && savedRange && !fields.has(`interval.${savedRange}`)) fields.set(`interval.${savedRange}`, legacy);
  fields.delete("interval");
  if (!pressedRange) fields.set(`interval.${next.range}`, next.interval);
  const chosenRange = coinChoice(fields.toString(), coin)?.range ?? savedRange;
  // A quiet coin can show all history in place of the chosen range. A candle size pressed there chooses no range.
  if (pressedRange || !chosenRange || chosenRange === next.range) {
    keepCoinChoice(fields, coin, { range: next.range, interval: exact || !pressedRange ? next.interval : undefined });
  }
}

/**
 * This coin page's own query. A client navigation renders the next coin before the address changes,
 * so until then the address still holds the previous coin's query.
 */
function usePageSearch(): string {
  const pathname = usePublicPathname();
  return typeof window === "undefined" || (pathname !== null && pathname !== window.location.pathname) ? "" : window.location.search;
}

/** No link names a range, and the viewer pressed none, on this coin or another: the chart may open on a closer look. */
const choseNoRange = (saved: string, search: string, coin: string) => !linkedRange(search) && !coinChoice(saved, coin) && !linkedRange(saved);

/** What a listed coin's or a sale's pool chart will open on: this coin's saved choice, as `useCoinChartControls` reads it, else `initial`. `chosen`: the viewer set its candle size, so all history is not fitted. `automatic`: nor its range. `first`: they picked nothing, so it tries 1 second candles, and `initial` where the pool is quiet. */
export function savedPoolControls(poolKey: string, initial: ChartControls): Readonly<{ controls: ChartControls; chosen: boolean; automatic: boolean; first: boolean }> {
  const saved = savedPreference("controls");
  if (choseNothing(saved, "", poolKey)) return { controls: LIVE_CHART_CONTROLS, chosen: false, automatic: true, first: true };
  const chosen = choseAllInterval(saved, "", poolKey);
  return { controls: preferredChartControls(saved, "", initial, poolKey, false, true), chosen, automatic: !chosen && choseNoRange(saved, "", poolKey), first: false };
}

/**
 * Whether the server read a chart for other controls than the viewer now prefers. The router reuses a coin's page
 * for some seconds, so it can predate a choice. A first load keeps the server's plot: `saved` is null while it hydrates.
 */
export function useOutdatedChart(requested: ChartControls, coin: string, livePreset: boolean): boolean {
  const saved = useChartPreference("controls");
  const search = usePageSearch();
  const [outdated] = useState(() => saved !== null && chartKey(preferredChartControls(saved, search, requested, coin, true, livePreset)) !== chartKey(requested));
  return outdated;
}

export function useCoinChartControls(compact: boolean | undefined, coin: string, initialControls: ChartControls, live = true, livePreset = live, seeded = false, autoAll?: () => ChartControls["interval"], opening?: Readonly<{ seconds: boolean }>) {
  // `opening`: a pool's chart, which tries 1 second candles on a first visit. `seconds`: the server found it to be one.
  const saved = useChartPreference("controls");
  const pageSearch = usePageSearch();
  const [search] = useState(pageSearch);
  useEffect(() => {
    if (compact && saved) saveChartControlsCookie(saved);
  }, [compact, saved]);
  const ready = seeded || !compact || saved !== null;
  // A seeded chart keeps the controls it opened on: a later server render (a refresh reads no chart) cannot move it.
  const [entry] = useState(initialControls);
  const { interval: initialInterval, range: initialRange } = seeded ? entry : initialControls;
  const first = opening !== undefined && (saved === null ? opening.seconds : choseNothing(saved, search, coin));
  const preferred = useMemo(
    () => {
      if (first) return LIVE_CHART_CONTROLS;
      const initial = { interval: initialInterval, range: initialRange };
      // A legacy local-only choice is mirrored for the next entry. Keep the current server plot intact.
      // An empty store still leaves the link's own controls to honor.
      return !seeded && compact && saved !== null
        ? preferredChartControls(saved, search, initial, coin, live, livePreset)
        : initial;
    },
    [first, seeded, compact, saved, search, coin, initialInterval, initialRange, live, livePreset],
  );
  const [selected, setControls] = useState<ChartControls | null>(null);
  const controls = !livePreset && selected?.range === "live" ? preferred : selected ?? preferred;
  const overrides = useRef(new Map<ChartControls["range"], ChartControls["interval"]>());
  function resolve(choice: ChartControls, remember: boolean, exact = false): ChartControls {
    let next = choice;
    // An interval the viewer picked on its own button is taken as given, even when it also changes the range (Live to all history).
    if (exact) return fitControls(choice);
    const leavingSeconds = controls.interval.endsWith("s") && !choice.interval.endsWith("s");
    if (!live && choice.range === "all" && (controls.range !== "all" || leavingSeconds) && remember) {
      return { ...choice, interval: overrides.current.get("all") ?? choice.interval };
    }
    if (live && (choice.range !== controls.range || leavingSeconds)) {
      const fields = new URLSearchParams(savedPreference("controls"));
      const own = coinChoice(fields.toString(), coin);
      const savedInterval = (own?.range === choice.range ? own.interval : undefined) ?? fields.get(`interval.${choice.range}`) ?? (fields.get("range") === choice.range ? fields.get("interval") : null);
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
    if (remember && displayed.range === "all" && !displayed.interval.endsWith("s") && (choice.range !== "all" || choice.interval.endsWith("s"))) overrides.current.set("all", displayed.interval);
    const next = resolve(choice, remember, exact);
    if (remember && live && next.range === controls.range && !next.interval.endsWith("s")) overrides.current.set(next.range, next.interval);
    if (remember && compact) saveChartControls(displayed, next, coin, exact);
    setControls(next);
    // An automatic step is not the viewer's choice: it stays out of the URL, so a reload or a shared link decides again.
    if (!remember) return next;
    const url = new URL(window.location.href);
    for (const [key, value] of new URLSearchParams(chartSearch(next))) url.searchParams.set(key, value);
    // The chart controls change the URL within the same coin entry.
    window.history.replaceState({ ...listOriginHistoryState(), blastListContent: window.history.state?.blastListContent }, "", url);
    return next;
  }
  // All history fits its candles to the coin until the viewer picks their size here.
  const chosen = choseAllInterval(saved ?? "", pageSearch, coin);
  // A manual commit puts both choices in the page query. Automatic changes leave it alone.
  const automatic = saved !== null && !chosen && choseNoRange(saved, pageSearch, coin);
  return { controls, ready, commit, chosen, automatic, first: ready && first && selected === null, resolveAuto: (choice: ChartControls) => resolve(choice, false), applyAuto: setControls };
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
