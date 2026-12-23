/**
 * The soft sounds for moving around: a menu or panel opens or closes, a tab changes, another page arrives.
 *
 * No component opts in. A press or a key takes note of what is open and chosen, and the page is read again just
 * after it: what changed is what sounds. A press that changes nothing is silent, and so is typing.
 */

import type { FeelEventTarget, FeelScope } from "./feel-scope.ts";

export type NavigationSound = "open" | "close" | "tab" | "page";

export type NavigationHost = Readonly<{
  target: FeelEventTarget;
  document: Document;
  scope: FeelScope;
  now: () => number;
  /** Whether Pages and menus is on: the page is not read while it is off. */
  on: () => boolean;
  play: (sound: NavigationSound) => void;
}>;

const PANELS = '[aria-expanded="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
/** A panel on its way out, or kept in the page while it is shut. */
const SHUT = "[hidden], [data-closed]";
const TO_CHOOSE = '[role="tab"]:not([aria-selected="true"]), [role="radio"]:not([aria-checked="true"])';
const CHOSEN = '[aria-selected="true"], [aria-checked="true"]';
const FIELDS = "input, textarea, select, [contenteditable]";

/** After a press: the next frame, then twice more for a panel that loads its code first. */
const LOOK_AGAIN_MS = [120, 350];
/** What changes later than this was not the press. */
const PRESS_MS = 500;
/** A tab that is a page of its own has sounded already when its page arrives. */
const TAB_PAGE_MS = 1_000;

/** The part of the page an event came from; a key can come from the document itself. */
const around = <Found extends Element>(event: Event, selector: string) =>
  (event.target as Partial<Element> | null)?.closest?.<Found>(selector) ?? null;

type Press = Readonly<{ at: number; panels: ReadonlySet<Element>; toChoose: readonly Element[]; path: string; leaving: boolean }>;

/** Installs the listeners, which go with the caller's scope. Returns what to call when another page has arrived. */
export function mountNavigationSounds({ document, now, on, play, scope, target }: NavigationHost): () => void {
  let press: Press | null = null;
  let lastTab = -Infinity;

  const path = () => document.location.pathname;
  const panels = () => new Set([...document.querySelectorAll(PANELS)].filter((panel) => !panel.closest(SHUT)));

  /** What the press changed. A new address belongs to the page that comes with it. */
  const change = (before: Press): NavigationSound | null => {
    if (now() - before.at > PRESS_MS || path() !== before.path) return null;
    if (before.toChoose.some((choice) => choice.isConnected && choice.matches(CHOSEN))) return "tab";
    const open = panels();
    if ([...open].some((panel) => !before.panels.has(panel))) return "open";
    // The menu a link was in goes away with the page it leaves.
    if (before.leaving) return null;
    return [...before.panels].some((panel) => !open.has(panel)) ? "close" : null;
  };

  const look = () => {
    const sound = press && change(press);
    if (!sound) return;
    press = null;
    if (sound === "tab") lastTab = now();
    play(sound);
  };

  const start = (event: Event) => {
    if (!on()) return;
    // A mouse press can close one panel before its click opens the next.
    look();
    const link = around<HTMLAnchorElement>(event, "a[href]");
    press = {
      at: now(),
      panels: panels(),
      toChoose: [...document.querySelectorAll(TO_CHOOSE)],
      path: path(),
      leaving: link?.origin === document.location.origin && link.pathname !== path(),
    };
    scope.raf(look);
    for (const ms of LOOK_AGAIN_MS) scope.after(look, ms);
  };

  for (const type of ["pointerdown", "pointerup", "click"]) scope.on<Event>(target, type, start);
  scope.on<KeyboardEvent>(target, "keydown", (event) => {
    const typing = event.key !== "Escape" && around(event, FIELDS) !== null;
    if (!event.repeat && !typing) start(event);
  });

  return () => {
    press = null;
    if (on() && now() - lastTab > TAB_PAGE_MS) play("page");
  };
}
