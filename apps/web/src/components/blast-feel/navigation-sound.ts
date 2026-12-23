/**
 * The soft sounds for moving around: a menu or panel opens or closes, a tab changes, another page arrives.
 *
 * No component opts in. For half a second after a press or a key the page is watched, and what changed is what
 * sounds. One press makes one sound at most. A press that changes nothing is silent, and so are typing and
 * whatever happens by itself.
 */

import type { FeelEventTarget, FeelScope } from "./feel-scope.ts";

export type NavigationSound = "open" | "close" | "tab" | "page";

export type NavigationHost = Readonly<{
  target: FeelEventTarget;
  document: Document;
  scope: FeelScope;
  now: () => number;
  /** Whether Pages and menus is on: the page is not watched while it is off. */
  on: () => boolean;
  play: (sound: NavigationSound) => void;
}>;

export type NavigationSounds = Readonly<{
  /** Another page has arrived. */
  page: () => void;
  dispose: () => void;
}>;

/** What arrives in the page when it opens. A fold and a menu's button stay, and say it with an attribute. */
const PANELS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open]';
/** A panel on its way out, or kept in the page while it is shut. */
const SHUT = "[hidden], [data-closed]";
const GROUP = '[role="tablist"], [role="radiogroup"]';
const CHOICE = '[role="tab"], [role="radio"]';
const CHOSEN = '[role="tab"][aria-selected="true"], [role="radio"][aria-checked="true"]';
/** The chosen one also when it is a link. */
const MARKED = `${CHOSEN}, a[aria-current="page"]`;
const FIELDS = "input, textarea, select, [contenteditable]";
/** In Blast mode a press on a coin trades it, and only the trade may sound. */
const TRADES = "html[data-buy-mode] [data-buy-mode-coin]";

const WATCHED: MutationObserverInit = {
  subtree: true, childList: true, attributes: true, attributeOldValue: true,
  attributeFilter: ["aria-expanded", "aria-selected", "aria-checked", "aria-current", "open", "hidden", "data-closed"],
};

/** What changes later than this was not the press. */
const PRESS_MS = 500;
/** The page a press leads to may take longer: a press that has sounded stays its only sound this long. */
const PAGE_MS = 5_000;

type Change = Exclude<NavigationSound, "page">;
/** When one press does several, the first of these is its sound. */
const FIRST: readonly Change[] = ["tab", "open", "close"];

/** A row of tabs or segments, and which one is chosen. */
type Tabs = Readonly<{ label: string | null; chosen: number }>;

type Gesture = {
  at: number;
  readonly path: string;
  /** The tabs the press was on. The next screen can bring its own copy of them. */
  readonly tabs: Tabs | null;
  /** On its way to another page: what opens or closes on the way goes with it. */
  leaving: boolean;
  /** The press is not over: its button is down, or its click is still to come. */
  held: boolean;
  change: Change | null;
  sounded: boolean;
};

/** The part of the page an event came from; a key can come from the document itself. */
const around = <Found extends Element>(event: Event, selector: string) =>
  (event.target as Partial<Element> | null)?.closest?.<Found>(selector) ?? null;

const readTabs = (group: Element): Tabs => ({
  label: group.getAttribute("aria-label"),
  chosen: [...group.querySelectorAll(CHOICE)].findIndex((choice) => choice.matches(CHOSEN)),
});

function isNextTab(before: Tabs, after: Tabs): boolean {
  return after.label === before.label && after.chosen >= 0 && after.chosen !== before.chosen;
}

function within(nodes: NodeList, selector: string): Element[] {
  return [...nodes].filter((node): node is Element => node.nodeType === 1)
    .flatMap((node) => [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)]);
}

function attributeChange(element: Element, name: string, before: string | null): Change | null {
  const now = element.getAttribute(name);
  if (now === before) return null;
  switch (name) {
    case "aria-expanded":
      return expandedChange(element, now, before);
    case "open":
      return now === null ? "close" : "open";
    case "hidden":
    case "data-closed":
      // Anything can be hidden; only a panel closes by it.
      if (!element.matches(PANELS)) return null;
      return element.matches(SHUT) ? "close" : "open";
    default:
      return element.matches(MARKED) ? "tab" : null;
  }
}

function expandedChange(element: Element, now: string | null, before: string | null): Change | null {
  if (now === "true") return "open";
  // A fold says that it shuts on its summary, and only while it moves.
  return now === "false" && (before === "true" || element.matches("summary")) ? "close" : null;
}

function nodesChange({ addedNodes, removedNodes, target }: MutationRecord, before: Tabs | null): Change | null {
  if (before && within(addedNodes, GROUP).some((group) => isNextTab(before, readTabs(group)))) return "tab";
  if ((target as Element).closest?.(SHUT)) return null;
  const panel = (nodes: NodeList) => within(nodes, PANELS).some((found) => !found.closest(SHUT));
  if (panel(addedNodes)) return "open";
  return panel(removedNodes) ? "close" : null;
}

/** Code can set an attribute more than once at a time: what it was before the first counts, against what it is now. */
function firstOfEach(records: readonly MutationRecord[]): MutationRecord[] {
  const seen = new Map<Node, Set<string>>();
  return records.filter(({ attributeName, target }) => {
    if (attributeName === null) return true;
    const names = seen.get(target) ?? new Set();
    if (names.has(attributeName)) return false;
    seen.set(target, names.add(attributeName));
    return true;
  });
}

/** Installs the listeners, which go with the caller's scope. */
export function mountNavigationSounds({ document, now, on, play, scope, target }: NavigationHost): NavigationSounds {
  let gesture: Gesture | null = null;
  let expiry = 0;

  const path = () => document.location.pathname;

  const read = (records: readonly MutationRecord[]) => {
    if (!gesture || gesture.sounded) return;
    // What changes under a new address belongs to the page that comes with it.
    if (path() !== gesture.path) return unwatch();
    const { tabs } = gesture;
    const changes = new Set(firstOfEach(records).map((record) => (record.type === "attributes"
      ? attributeChange(record.target as Element, record.attributeName!, record.oldValue)
      : nodesChange(record, tabs))));
    changes.add(gesture.change);
    gesture.change = FIRST.find((change) => changes.has(change)) ?? null;
    say();
  };
  const observer = new document.defaultView!.MutationObserver(read);

  const unwatch = () => {
    scope.clear(expiry);
    observer.disconnect();
  };
  const watch = () => {
    unwatch();
    observer.observe(document, WATCHED);
    expiry = scope.after(unwatch, PRESS_MS);
  };

  const say = () => {
    if (!gesture?.change || (gesture.leaving && gesture.change !== "tab")) return;
    // A press that closed something can still open another.
    if (gesture.held && gesture.change === "close") return;
    gesture.sounded = true;
    unwatch();
    play(gesture.change);
  };

  const settle = () => {
    if (gesture) gesture.held = false;
    read(observer.takeRecords());
  };

  const forget = () => {
    gesture = null;
    unwatch();
  };

  const start = (event: Event) => {
    forget();
    if (!on() || around(event, TRADES)) return;
    const tabs = around(event, GROUP);
    gesture = { at: now(), path: path(), tabs: tabs && readTabs(tabs), leaving: false, held: true, change: null, sounded: false };
    watch();
  };

  /** The rest of a press: the button comes up, then the click. A click with no press before it is the page's own. */
  const go = (event: Event) => {
    if (!gesture || (!gesture.held && now() - gesture.at > PRESS_MS)) return;
    gesture.at = now();
    if (gesture.sounded) return;
    const link = event.type === "click" ? around<HTMLAnchorElement>(event, "a[href]") : null;
    gesture.leaving = link?.origin === document.location.origin && link.pathname !== path();
    watch();
    scope.raf(settle);
  };

  scope.on<Event>(target, "pointerdown", start);
  for (const type of ["pointerup", "pointercancel", "click"]) scope.on<Event>(target, type, go);
  scope.on<KeyboardEvent>(target, "keydown", (event) => {
    if (event.repeat) return;
    // Typing, also when the letter comes right after the press that chose the field.
    if (event.key !== "Escape" && around(event, FIELDS)) return forget();
    start(event);
    scope.raf(settle);
  });
  // A phone's keyboard and a paste press no key. A switch or a slider has no `inputType`.
  scope.on<InputEvent>(target, "input", (event) => { if (event.inputType !== undefined) forget(); });

  return {
    page: () => {
      const heard = gesture?.sounded && now() - gesture.at < PAGE_MS;
      forget();
      if (on() && !heard) play("page");
    },
    dispose: unwatch,
  };
}
