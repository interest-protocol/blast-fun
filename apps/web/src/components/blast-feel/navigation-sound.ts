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
/** Where the library mounts each panel. */
const PORTAL = "[data-base-ui-portal]";
/** Tabs, segments, and segments that are links. */
const GROUP = '[role="tablist"], [role="radiogroup"], nav[aria-label]';
const CHOICE = '[role="tab"], [role="radio"], a[href]';
const CHOSEN = '[role="tab"][aria-selected="true"], [role="radio"][aria-checked="true"], a[aria-current="page"]';
const FIELDS = "input, textarea, select, [contenteditable]";
/** What can answer a press late, once its data or its code is here. */
const CONTROL = 'a, button, summary, label, select, [role="button"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="option"], [role^="menuitem"]';
/** Held down with another key, these do nothing by themselves. */
const MODIFIERS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta"]);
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

/** A row of tabs or segments, and which one was chosen. */
type Tabs = Readonly<{ group: Element; chosen: number }>;

type Gesture = {
  at: number;
  readonly path: string;
  /** The tabs the press was on. The next screen can bring its own copy of them. */
  readonly tabs: Tabs | null;
  /** On a control, or by a key. Any other press changes the page at once or not at all. */
  readonly late: boolean;
  /** On its way to another page: the menu it was in shuts with it. */
  leaving: boolean;
  /** The press is not over: its button is down, or its click is still to come. */
  held: boolean;
  change: Change | null;
  sounded: boolean;
};

/** The part of the page an event came from; a key can come from the document itself. */
const around = <Found extends Element>(event: Event, selector: string) =>
  (event.target as Partial<Element> | null)?.closest?.<Found>(selector) ?? null;

const chosenIn = (group: Element): number =>
  [...group.querySelectorAll(CHOICE)].findIndex((choice) => choice.matches(CHOSEN));

/** The screen that came with the press brought its own copy of the tabs, with another one chosen. */
function isNextTab({ group, chosen }: Tabs, document: Document): boolean {
  const label = group.getAttribute("aria-label");
  if (group.isConnected || label === null) return false;
  const next = document.querySelector(`:is(${GROUP})[aria-label=${JSON.stringify(label)}]`);
  const now = next ? chosenIn(next) : -1;
  return now >= 0 && now !== chosen;
}

function attributeChange(element: Element, name: string, before: string | null): Change | null {
  const now = element.getAttribute(name);
  if (now === before) return null;
  switch (name) {
    case "aria-expanded":
      // A field says whether it has suggestions: they come and go by themselves.
      return element.matches(FIELDS) ? null : expandedChange(element, now, before);
    case "open":
      return now === null ? "close" : "open";
    case "hidden":
    case "data-closed":
      // Anything can be hidden; only a panel closes by it.
      if (!element.matches(PANELS)) return null;
      return element.matches(SHUT) ? "close" : "open";
    default:
      return element.matches(CHOSEN) ? "tab" : null;
  }
}

function expandedChange(element: Element, now: string | null, before: string | null): Change | null {
  if (now === "true") return "open";
  // A fold says that it shuts on its summary, and only while it moves.
  return now === "false" && (before === "true" || element.matches("summary")) ? "close" : null;
}

/** Only a panel itself or what its portal holds: a list that changes is not looked through. */
function nodesChange({ addedNodes, removedNodes, target }: MutationRecord): Change | null {
  const host = (target as Element).closest?.(`${PORTAL}, ${PANELS}`);
  if (host?.closest(SHUT)) return null;
  const inPortal = host?.matches(PORTAL);
  // What a search finds comes and goes inside its panel, and is no panel.
  const inPanel = host && !inPortal;
  const isPanel = (node: Node) => {
    if (node.nodeType !== 1) return false;
    const element = node as Element;
    const itself = !inPanel && element.matches(PANELS);
    const brings = inPortal || element.matches(PORTAL);
    const found = itself ? element : brings && element.querySelector(PANELS);
    return Boolean(found && !found.closest(SHUT));
  };
  if ([...addedNodes].some(isPanel)) return "open";
  return [...removedNodes].some(isPanel) ? "close" : null;
}

/** A fold said that it shuts when it started to: at the end of its motion it drops that word and `open` together. */
function endsFold(fold: Node, records: readonly MutationRecord[]): boolean {
  return records.some(({ attributeName, oldValue, target }) => attributeName === "aria-expanded" && oldValue === "false"
    && target.parentNode === fold && !(target as Element).hasAttribute("aria-expanded"));
}

function changeOf(record: MutationRecord, records: readonly MutationRecord[]): Change | null {
  const { attributeName, oldValue, target } = record;
  if (attributeName === null) return nodesChange(record);
  if (attributeName === "open" && endsFold(target, records)) return null;
  return attributeChange(target as Element, attributeName, oldValue);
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
    const first = firstOfEach(records);
    const changes = new Set(first.map((record) => changeOf(record, first)));
    changes.add(gesture.change);
    if (gesture.tabs && records.some(({ addedNodes }) => addedNodes.length) && isNextTab(gesture.tabs, document)) changes.add("tab");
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
    if (!gesture?.change) return;
    // A press that closed something can still open another, or lead to a page.
    if (gesture.change === "close" && (gesture.held || gesture.leaving)) return;
    gesture.sounded = true;
    unwatch();
    play(gesture.change);
  };

  const settle = () => {
    if (gesture) gesture.held = false;
    read(observer.takeRecords());
    if (!gesture?.late) unwatch();
  };

  const forget = () => {
    gesture = null;
    unwatch();
  };

  const start = (event: Event) => {
    forget();
    if (!on()) return;
    const group = around(event, GROUP);
    // A trade makes its own sound.
    const sounded = around(event, TRADES) !== null;
    const late = event.type === "keydown" || around(event, CONTROL) !== null;
    gesture = { at: now(), path: path(), tabs: group && { group, chosen: chosenIn(group) }, late, leaving: false, held: true, change: null, sounded };
    if (!sounded) watch();
  };

  /** The rest of a press: the button comes up, then the click. A click with no press before it is the page's own. */
  const go = (event: Event) => {
    if (!gesture || (!gesture.held && now() - gesture.at > PRESS_MS)) return;
    if (event.type === "click" && !event.isTrusted) {
      // The page clicked by itself. During a press that is how the press works, after it that is something else.
      if (!gesture.held) forget();
      return;
    }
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
    if (event.repeat || MODIFIERS.has(event.key)) return;
    // Typing, also when the letter comes right after the press that chose the field.
    if (event.key !== "Escape" && around(event, FIELDS)) return forget();
    start(event);
    scope.raf(settle);
  });
  // A phone's keyboard and a paste press no key. A switch or a slider has no `inputType`.
  scope.on<InputEvent>(target, "input", (event) => { if (event.inputType !== undefined) forget(); });

  // The browser's own Back is no press on the page: its page sounds, whatever the last press did.
  scope.on<Event>(document.defaultView!, "popstate", () => { if (gesture && now() - gesture.at > PRESS_MS) forget(); });

  return {
    page: () => {
      const heard = gesture?.sounded && now() - gesture.at < PAGE_MS;
      forget();
      if (on() && !heard) play("page");
    },
    dispose: unwatch,
  };
}
