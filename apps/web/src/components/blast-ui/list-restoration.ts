"use client";

import { isOverviewReturn } from "./nav.ts";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

/** `inner`: the places inside the parts that scroll by themselves (`data-scrolls`), by name: down and across. */
export type Position = Readonly<{ top: number; left: number; row: string | null; offset: number; focus: string | null; inner?: Readonly<Record<string, readonly [number, number]>> }>;
type SavedList<T> = Readonly<{ value: T; position: Position; positionKey?: string }>;
const STATE_KEY = "blastLists";
const LIST_TRAVERSAL_EVENT = "blast:list-traversal";
const pendingScrollPositions = new Map<string, Position>();
export const captureLists = () => window.dispatchEvent(new window.Event("blast:capture-lists"));

let traversedEntry: {
  href: string;
  entry: string | undefined;
  lists: unknown;
  content: unknown;
  /** The page being left can write these back into the entry before the entry's own page mounts and reads `content`. */
  claimed?: true;
} | undefined;
let checkedDocumentTraversal = false;

function recordTraversal(state: { blastLists?: unknown; blastListContent?: unknown } | null): void {
  // The router can replace the entry before it mounts the destination.
  traversedEntry = {
    href: window.location.href,
    entry: window.navigation?.currentEntry?.key,
    lists: state?.[STATE_KEY],
    content: state?.blastListContent,
  };
}

export function useListTraversal(matchesPath: (pathname: string) => boolean): void {
  useLayoutEffect(() => {
    const traversed = (event: PopStateEvent) => {
      if (!matchesPath(window.location.pathname)) return;
      recordTraversal(event.state);
      // The router may have mounted the destination during this event.
      window.dispatchEvent(new window.Event(LIST_TRAVERSAL_EVENT));
    };
    window.addEventListener("popstate", traversed, true);
    return () => window.removeEventListener("popstate", traversed, true);
  }, [matchesPath]);
}

function currentTraversal() {
  if (traversedEntry?.href === window.location.href && traversedEntry.entry === window.navigation?.currentEntry?.key) return traversedEntry;
  traversedEntry = undefined;
}

function recordDocumentTraversal(): void {
  if (checkedDocumentTraversal) return;
  checkedDocumentTraversal = true;
  const [navigation] = (window.performance.getEntriesByType?.("navigation") ?? []) as PerformanceNavigationTiming[];
  if (navigation?.type === "back_forward" && navigation.name === window.location.href && !currentTraversal()) {
    recordTraversal(window.history.state);
  }
}

function restoreTraversedLists(): boolean {
  const traversal = currentTraversal();
  if (!traversal || traversal.claimed) return false;
  // A child content hook may claim the saved state before its parent list mounts.
  traversal.claimed = true;
  const { lists, content } = traversal;
  const state = window.history.state ?? {};
  if ((!state[STATE_KEY] && lists) || (!state.blastListContent && content)) {
    window.history.replaceState({
      ...state,
      [STATE_KEY]: state[STATE_KEY] ?? lists,
      blastListContent: state.blastListContent ?? content,
    }, "");
    return true;
  }
  return false;
}

/** Form-driven navigation uses the same contextual return path as a list link. */
export function rememberListOrigin(href: string, surface?: "wallet"): void {
  captureLists();
  stageListOrigin(href, surface);
}

function homeTab(tab: unknown) {
  if (tab === "wallet") return "Wallet";
  if (tab === "launches") return "Launches";
  if (tab === "trending") return "Trending";
  if (tab === "posts") return "Theses";
  return undefined;
}

function stageListOrigin(href: string, surface?: "wallet"): void {
  try {
    window.sessionStorage.setItem("blast:list-origin", JSON.stringify({
      from: window.location.href,
      fromLength: window.history.length,
      fromEntry: window.navigation?.currentEntry?.key,
      tab: surface ?? savedList<{ tab?: string }>("home")?.value.tab,
      to: new URL(href, window.location.href).href,
      at: Date.now(),
    }));
  } catch { /* Storage may be unavailable. */ }
}

/** The entry of the page being left is already one step back: the page on its way takes the current one. */
export function originIsBehind(): void {
  try {
    const staged = JSON.parse(window.sessionStorage.getItem("blast:list-origin") ?? "null");
    if (staged) window.sessionStorage.setItem("blast:list-origin", JSON.stringify({ ...staged, fromLength: window.history.length - 1 }));
  } catch { /* Storage may be unavailable. */ }
}

/** Preserve Next's private history fields; each entry owns its own list snapshots. */
export function savedList<T>(identity: string): SavedList<T> | undefined {
  return typeof window === "undefined" ? undefined : window.history.state?.[STATE_KEY]?.[identity];
}

function scroller(root: HTMLElement): HTMLElement {
  for (let node = root.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement;
}

const innerOf = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>("[data-scrolls]"));

/** Only the parts that were scrolled, so a page without any saves what it always did. */
function innerPlaces(root: HTMLElement): Pick<Position, "inner"> {
  const moved = innerOf(root).filter(({ scrollTop, scrollLeft }) => scrollTop || scrollLeft);
  return moved.length ? { inner: Object.fromEntries(moved.map((part) => [part.dataset.scrolls!, [part.scrollTop, part.scrollLeft]])) } : {};
}

const restorableRow = "[data-list-row]:not([data-visual-copy] *)";

// A coin can occupy several lanes at once. Keep the public coin key intact
// for row motion, but distinguish anchors when restoring browser history.
function anchorOf(row: HTMLElement) {
  return row.dataset.listLane ? JSON.stringify([row.dataset.listLane, row.dataset.listRow]) : row.dataset.listRow;
}

function rowAt(root: HTMLElement, key: string | null): HTMLElement | undefined {
  return Array.from(root.querySelectorAll<HTMLElement>(restorableRow)).find(row => anchorOf(row) === key);
}

export function positionOf(root: HTMLElement, target?: Element | null, scroll = scroller(root)): Position {
  const edge = scroll === document.scrollingElement ? 0 : scroll.getBoundingClientRect().top;
  const focused = document.activeElement;
  const origin = target && root.contains(target) ? target : focused && root.contains(focused) ? focused : null;
  const row = origin?.closest<HTMLElement>(restorableRow) ?? Array.from(root.querySelectorAll<HTMLElement>(restorableRow)).find(row => row.getBoundingClientRect().bottom > edge);
  return { ...innerPlaces(root), top: scroll.scrollTop, left: scroll.scrollLeft, row: row ? anchorOf(row) ?? null : null, offset: (row?.getBoundingClientRect().top ?? edge) - edge,
    focus: target?.closest("a[href]")?.getAttribute("href") ?? (focused?.matches("a[href]") && root.contains(focused) ? focused.getAttribute("href") : null) };
}

/** Capture the first visible row that will survive a held reorder, immediately before release. */
export function anchorListReorder(root: HTMLElement, surviving: ReadonlySet<string>): (() => void) | undefined {
  const scroll = scroller(root);
  const documentScroll = scroll === document.scrollingElement || scroll === document.documentElement;
  const edge = documentScroll ? 0 : scroll.getBoundingClientRect().top;
  const end = documentScroll ? window.innerHeight : edge + scroll.clientHeight;
  for (const row of root.querySelectorAll<HTMLElement>(restorableRow)) {
    const key = anchorOf(row);
    if (!key || !surviving.has(key)) continue;
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= edge || rect.top >= end) continue;
    const top = rect.top;
    return () => {
      const next = rowAt(root, key);
      if (next) scroll.scrollTop += next.getBoundingClientRect().top - top;
    };
  }
}

/** Returns how to keep the place for one more frame when the pressed link is focused again. */
export function restorePosition(root: HTMLElement, position: Position, scroll = scroller(root)): (() => void) | undefined {
  for (const part of innerOf(root)) [part.scrollTop, part.scrollLeft] = position.inner?.[part.dataset.scrolls!] ?? [0, 0];
  const row = rowAt(root, position.row);
  const edge = scroll === document.scrollingElement ? 0 : scroll.getBoundingClientRect().top;
  const part = row?.closest<HTMLElement>("[data-scrolls]");
  if (row && part && position.inner?.[part.dataset.scrolls!]) {
    // The page goes back first, and its part of the page brings the row where it was.
    scroll.scrollTop = position.top;
    part.scrollTop += row.getBoundingClientRect().top - edge - position.offset;
  } else scroll.scrollTop = row ? scroll.scrollTop + row.getBoundingClientRect().top - edge - position.offset : position.top;
  scroll.scrollLeft = position.left;
  const focus = position.focus && [row ?? root, ...(row ?? root).querySelectorAll<HTMLElement>("a[href]")].find(
    link => link.matches("a[href]") && link.getAttribute("href") === position.focus && !link.closest("[inert]"),
  );
  if (!focus) return;
  focus.focus({ preventScroll: true });
  const { scrollTop } = scroll;
  const partTop = part?.scrollTop;
  return () => {
    scroll.scrollTop = scrollTop;
    if (part && partTop !== undefined) part.scrollTop = partTop;
  };
}

/** Restore content first, then anchor once its local loading has settled. No timed scroll retries. */
export function useListRestoration<T>(
  identity: string,
  value: T | (() => T),
  restore: (value: T) => void,
  { restoreOnMount = "always", enabled = true }: Readonly<{ restoreOnMount?: "always" | "history-traversal"; enabled?: boolean }> = {},
) {
  const root = useRef<HTMLDivElement>(null);
  const current = useRef({ value, restore });
  const saveChanges = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => { current.current = { value, restore }; });
  useLayoutEffect(() => { saveChanges.current?.(); }, [value]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !enabled) return;
    const historyOnly = restoreOnMount === "history-traversal";
    let observer: MutationObserver | undefined;
    let frame = 0;
    let scrollTimer = 0;
    let keepEntryCurrent = false;
    let waitingForPosition = false;
    const writeEntry = (target?: Element | null, retainPosition = false) => {
      const state = window.history.state ?? {};
      const previous = savedList<T>(identity);
      const positionKey = historyOnly ? previous?.positionKey ?? window.crypto.randomUUID() : undefined;
      if (positionKey && !retainPosition) pendingScrollPositions.delete(positionKey);
      const position = retainPosition && previous ? previous.position : positionOf(element, target);
      // A snapshot reader can include committed child state at the moment history is written.
      const { value } = current.current;
      const snapshot = typeof value === "function" ? (value as () => T)() : value;
      const saved = { value: snapshot, position, ...(positionKey ? { positionKey } : {}) };
      writeState({ ...state, [STATE_KEY]: { ...state[STATE_KEY], [identity]: saved } });
    };
    const saveCurrent = () => {
      // A visible preview can change while its content still delays the scroll anchor.
      if (keepEntryCurrent || waitingForPosition) writeEntry(undefined, waitingForPosition);
    };
    const saveScroll = (event: Event) => {
      if (!keepEntryCurrent) return;
      const scroll = scroller(element);
      const inner = event.target instanceof HTMLElement && event.target.dataset.scrolls !== undefined && element.contains(event.target);
      if (!inner && event.target !== scroll && event.target !== document) return;
      const entry = savedList<T>(identity);
      if (!entry?.positionKey) return;
      const top = scroll.scrollTop;
      // Keep scroll in memory until it settles so immediate history traversal
      // sees the latest offset without rewriting history on every scroll event.
      pendingScrollPositions.set(entry.positionKey, inner ? positionOf(element) : {
        ...entry.position, ...innerPlaces(element), top, left: scroll.scrollLeft, offset: entry.position.offset + entry.position.top - top,
      });
      window.clearTimeout(scrollTimer);
      if (event.type === "scrollend") {
        saveCurrent();
      } else if (!("onscrollend" in document)) {
        scrollTimer = window.setTimeout(() => {
          if (entry === savedList<T>(identity)) saveCurrent();
        }, 150);
      }
    };
    const startSaving = () => {
      if (!historyOnly) return;
      waitingForPosition = false;
      keepEntryCurrent = true;
      // The lists are back. One that mounts later in this visit starts at its first page.
      if (traversedEntry) traversedEntry.content = undefined;
      writeEntry();
    };
    const initializeEntry = () => {
      if (!historyOnly) return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(startSaving);
    };
    const capture = (target?: Element | null) => {
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      captureContent();
      writeEntry(target);
    };
    const restoreEntry = (event?: Event) => {
      if (event && isOverviewReturn(event)) {
        observer?.disconnect();
        window.cancelAnimationFrame(frame);
        return;
      }
      keepEntryCurrent = false;
      waitingForPosition = false;
      window.clearTimeout(scrollTimer);
      restoreTraversedLists();
      const saved = savedList<T>(identity);
      if (!saved) {
        initializeEntry();
        return;
      }
      const position = (saved.positionKey && pendingScrollPositions.get(saved.positionKey)) || saved.position;
      waitingForPosition = historyOnly;
      current.current.restore(saved.value);
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      const finish = () => {
        if (element.querySelector('[aria-busy="true"], [data-restoration-pending="true"]')) return;
        observer?.disconnect();
        window.cancelAnimationFrame(frame);
        // Let React commit restored controls/expanded content and Next finish its own scroll pass.
        frame = window.requestAnimationFrame(() => {
          const keepPlace = restorePosition(element, position);
          startSaving();
          // A list may answer the focus by scrolling its row clear of pinned titles on the next frame. That is for a
          // reader who moves by keyboard, so the place Home was left in wins before the frame is drawn.
          if (keepPlace) frame = window.requestAnimationFrame(keepPlace);
        });
      };
      observer = new MutationObserver(finish);
      observer.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-busy", "data-restoration-pending"] });
      frame = window.requestAnimationFrame(finish);
    };
    const leaving = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest<HTMLAnchorElement>("a[href]");
      if (link && !link.hasAttribute("data-page-return") && link.origin === window.location.origin && link.target !== "_blank") {
        capture(target);
        stageListOrigin(link.href);
      }
    };
    const pagehide = () => capture();
    const traversalEvent = historyOnly ? LIST_TRAVERSAL_EVENT : "popstate";
    if (historyOnly) {
      recordDocumentTraversal();
      // Browser Forward may leave Home without a link click or pagehide.
      saveChanges.current = saveCurrent;
      document.addEventListener("scrollend", saveScroll, true);
      document.addEventListener("scroll", saveScroll, true);
    }
    if (!historyOnly || currentTraversal()) restoreEntry();
    else initializeEntry();
    document.addEventListener("click", leaving, true);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("blast:capture-lists", pagehide);
    window.addEventListener(traversalEvent, restoreEntry);
    return () => {
      if (historyOnly) {
        currentTraversal();
        saveChanges.current = undefined;
        document.removeEventListener("scrollend", saveScroll, true);
        document.removeEventListener("scroll", saveScroll, true);
        window.clearTimeout(scrollTimer);
      }
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      document.removeEventListener("click", leaving, true);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("blast:capture-lists", pagehide);
      window.removeEventListener(traversalEvent, restoreEntry);
    };
  }, [identity, restoreOnMount, enabled]);
  return root;
}

/** On Back, mount as many rows as the user left before measuring the list.
 * Read only the pending traversal. A reload or a fresh Home link starts at page one. */
export function initialListContent<T>(identity: string, fallback: T): T {
  const entry = traversedEntry;
  if (!entry || typeof window === "undefined" || entry.href !== window.location.href ||
      entry.entry !== window.navigation?.currentEntry?.key) return fallback;
  const content = entry.content as Record<string, T> | undefined;
  return content?.[identity] ?? fallback;
}

type Content = Readonly<Record<string, unknown>>;

/**
 * Choices made on each history entry, held from the moment they change: the browser's own Back gives no time to write
 * them into the entry it leaves. Only where the browser names its entries, so no choice reaches another visit.
 */
const made = new Map<string, Content>();
const entryKey = () => window.navigation?.currentEntry?.key;

function choicesHere(): Content {
  if (typeof window === "undefined") return {};
  const entry = entryKey();
  return { ...window.history.state?.blastListContent, ...(entry === undefined ? undefined : made.get(entry)) };
}

/** Ordered items belong to the same history entry as its controls and scroll anchor. */
export function savedListContent<T>(identity: string): T | undefined {
  return choicesHere()[identity] as T | undefined;
}

const MOST_ENTRIES = 50;

function hold(identity: string, value: unknown): void {
  const entry = entryKey();
  if (entry === undefined) return;
  const content = { ...made.get(entry), [identity]: value };
  // The entry in use goes last, so the longest unused one is forgotten first.
  made.delete(entry);
  made.set(entry, content);
  const [oldest] = made.keys();
  if (made.size > MOST_ENTRIES && oldest !== undefined) made.delete(oldest);
}

/** Safari refuses more than 100 writes in 30 seconds. A place or choice that was not saved must not stop the page. */
function writeState(state: unknown): void {
  try {
    window.history.replaceState(state, "");
  } catch { /* It is saved with the next change. */ }
}

/** One history write for them all, and none for what the entry already holds. */
function writeContent(content: Content): void {
  const state = window.history.state ?? {};
  const saved = (state.blastListContent ?? {}) as Content;
  if (Object.entries(content).every(([identity, value]) => identity in saved && JSON.stringify(saved[identity]) === JSON.stringify(value))) return;
  writeState({ ...state, blastListContent: { ...saved, ...content } });
}

let batch: Record<string, unknown> | null = null;

/** Every list's choice, saved together as the reader leaves the page. */
function captureContent(): void {
  carried = null;
  const choices: Record<string, unknown> = {};
  batch = choices;
  window.dispatchEvent(new window.Event("blast:capture-content"));
  batch = null;
  writeContent(choices);
}

/** What a page's lists hold as one of its own tabs opens under another address: `to` takes them over from `from`. */
let carried: Readonly<{ from: string; to: string; content: Content }> | null = null;

/**
 * Call before a tab of the page navigates to `href`, its own history entry: each tab's filter is still there when the
 * reader comes back to it. A link from anywhere else starts a new visit.
 */
export function carryLists(href: string): void {
  captureContent();
  carried = { from: window.location.href, to: new URL(href, window.location.href).href, content: choicesHere() };
}

function adoptCarried(): void {
  if (!carried || window.location.href === carried.from) return;
  const { to, content } = carried;
  carried = null;
  if (window.location.href === to) writeContent({ ...content, ...choicesHere() });
}

/** Record control choices at interaction time; pagehide can run after a reload has saved its entry. */
export function saveListContent<T>(identity: string, value: T): void {
  hold(identity, value);
  if (batch) batch[identity] = value;
  else writeContent({ [identity]: value });
}

/** The page the reader is on: another history entry, or another address in this one, is another page. */
const pageKey = () => (entryKey() ?? window.history.length) + ":" + window.location.pathname;

/** A choice settles first: Safari refuses more than 100 history writes in 30 seconds. */
const SAVE_AFTER_MS = 350;

/** Keep this above any keyed market that can remount during a router refresh. */
export type ListVisit<T> = { current: { identity: string; entry: string; pathname: string; value: T } | null };
export function useListVisit<T>(): ListVisit<T> {
  return useRef<ListVisit<T>["current"]>(null);
}

export function useListContent<T>(
  identity: string | null,
  value: T,
  restore: (value: T) => void,
  { restoreOnMount = false, visit: visitRef }: { restoreOnMount?: boolean; visit?: ListVisit<T> } = {},
): void {
  const initial = useRef(value);
  const kept = useRef(identity);
  const current = useRef({ value, restore });
  useLayoutEffect(() => {
    current.current = { value, restore };
    // A tab that opened under its own address may keep this list mounted.
    adoptCarried();
  });
  useLayoutEffect(() => {
    if (identity === null) {
      if (visitRef) visitRef.current = null;
      return;
    }
    const page = pageKey();
    const capture = () => saveListContent(identity, current.current.value);
    // Another wallet or person in the same list starts with none of the last one's choices.
    const fresh = kept.current !== identity;
    kept.current = identity;
    const back = () => {
      if (visitRef) visitRef.current = null;
      restoreTraversedLists();
      adoptCarried();
      const saved = savedListContent<T>(identity);
      if (saved !== undefined) {
        current.current.restore(saved);
        // The list can close before the restored value renders.
        current.current = { ...current.current, value: saved };
      } else if (visitRef) current.current.restore(initial.current);
      else if (fresh && restoreOnMount) {
        current.current.restore(initial.current);
        current.current = { ...current.current, value: initial.current };
      }
    };
    if (restoreTraversedLists() || (restoreOnMount && !visitRef)) back();
    window.addEventListener("blast:capture-content", capture);
    window.addEventListener(LIST_TRAVERSAL_EVENT, back);
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("blast:capture-content", capture);
      window.removeEventListener(LIST_TRAVERSAL_EVENT, back);
      window.removeEventListener("popstate", back);
      // A tab of the page closes its list without leaving the page: it opens as it was left.
      if (restoreOnMount && !visitRef && pageKey() === page) capture();
    };
  }, [identity, restoreOnMount, visitRef]);

  // The browser's own Back gives no moment to save: the choice is held at once and written soon after.
  const written = restoreOnMount && !visitRef && identity !== null ? JSON.stringify([identity, value]) : null;
  const first = useRef(written);
  useLayoutEffect(() => {
    if (identity === null || written === null || written === first.current) return;
    first.current = null;
    hold(identity, current.current.value);
    const page = pageKey();
    const timer = setTimeout(() => {
      if (pageKey() === page) saveListContent(identity, current.current.value);
    }, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [identity, written]);

  // A refresh can replace history.state and remount a market in the same commit.
  // Never reuse a choice for a new history entry, even if its URL is identical.
  useLayoutEffect(() => {
    if (!visitRef || identity === null) return;
    // After Back, a new link can replace a forward entry without increasing history.length.
    // On older browsers only recover at the original URL. Chart changes explicitly carry the choice.
    const entry = window.navigation?.currentEntry?.key ?? window.history.length + ":" + window.location.href;
    const pathname = window.location.pathname;
    const previous = visitRef.current;
    const same = previous?.identity === identity && previous.entry === entry && previous.pathname === pathname;
    const saved = savedListContent<T>(identity);
    const choice = saved !== undefined ? saved : same ? previous.value : initial.current;
    visitRef.current = { identity, entry, pathname, value: choice };
    const lost = window.history.state?.blastListContent?.[identity] === undefined;
    if (lost && (same || saved !== undefined) && choice !== initial.current) saveListContent(identity, choice);
    if (choice !== current.current.value) current.current.restore(choice);
  });
}

/** The destination entry keeps its own contextual Back link, including browsers without Navigation API. */
const originSnapshot = (): string | null => {
  const origin = window.history.state?.blastOrigin;
  return typeof origin === "string" ? origin : null;
};
const serverOrigin = () => null;
export function listOriginHistoryState(): Readonly<{ blastOrigin: string | null; blastOriginEntry?: string; blastOriginLength?: number; blastHomeTab?: string }> {
  const entry = window.history.state?.blastOriginEntry;
  const label = window.history.state?.blastHomeTab;
  const length = window.history.state?.blastOriginLength;
  return {
    blastOrigin: originSnapshot(),
    blastOriginEntry: typeof entry === "string" ? entry : undefined,
    ...(typeof label === "string" ? { blastHomeTab: label } : {}),
    ...(typeof length === "number" ? { blastOriginLength: length } : {}),
  };
}

function writeListOrigin(state: ReturnType<typeof listOriginHistoryState>): void {
  window.history.replaceState({ ...window.history.state, ...state }, "");
  window.dispatchEvent(new window.Event("blast:list-origin"));
}

function subscribeOrigin(change: () => void) {
  window.addEventListener("blast:list-origin", change);
  window.addEventListener("popstate", change);
  return () => { window.removeEventListener("blast:list-origin", change); window.removeEventListener("popstate", change); };
}
export function useListOrigin(route: string): string | null {
  const origin = useSyncExternalStore(subscribeOrigin, originSnapshot, serverOrigin);
  const remembered = useRef<{
    entry: string | undefined;
    pathname: string;
    route: string;
    origin: ReturnType<typeof listOriginHistoryState>;
  } | null>(null);
  useLayoutEffect(() => {
    // Even two entries for the same URL can have different origins.
    const traversed = (event: PopStateEvent) => {
      remembered.current = null;
      recordTraversal(event.state);
    };
    window.addEventListener("popstate", traversed);
    return () => window.removeEventListener("popstate", traversed);
  }, []);

  useLayoutEffect(() => {
    const entry = window.navigation?.currentEntry?.key;
    const pathname = window.location.pathname;
    const current = listOriginHistoryState();
    const previous = remembered.current;
    if (current.blastOrigin) {
      remembered.current = { entry, pathname, route, origin: current };
    } else if (previous?.route === route && previous.pathname === pathname && previous.entry === entry) {
      // Next's router refresh can replace the current history state before layout effects run.
      writeListOrigin(previous.origin);
    } else {
      remembered.current = null;
    }
  });

  useLayoutEffect(() => {
    if (originSnapshot()) return;
    try {
      const raw = window.sessionStorage.getItem("blast:list-origin");
      if (!raw) return;
      const pending = JSON.parse(raw);
      if (pending.to !== window.location.href || Date.now() - pending.at > 30_000) return;
      window.sessionStorage.removeItem("blast:list-origin");
      const from = new URL(pending.from);
      if (from.origin !== window.location.origin) return;
      writeListOrigin({
        blastOrigin: from.href,
        blastHomeTab: homeTab(pending.tab),
        blastOriginLength: Number.isSafeInteger(pending.fromLength) ? pending.fromLength : undefined,
        blastOriginEntry: typeof pending.fromEntry === "string" ? pending.fromEntry : undefined,
      });
    } catch { /* A direct visit or unavailable storage uses the default Back link. */ }
  }, [route]);
  return origin;
}
