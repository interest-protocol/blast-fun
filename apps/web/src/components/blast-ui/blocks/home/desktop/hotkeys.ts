/*
 * Home's hotkeys, the board's rules (V60): one key per action and per tab across Home; taking a
 * key another action or tab holds swaps the two. Pure, so the screen can keep the keys where it
 * likes (the board saves them to localStorage "blast.keys").
 */
import { DESKTOP_TAB_KEYS, DESKTOP_TAB_NAME, type DesktopHomeTab } from "./desktop-tabs.ts";

/** What a Home hotkey does, in the Shortcuts dialog's order. */
export type HomeAction = "search" | "launch" | "blast" | "swap" | "portfolio" | "sound" | "pay" | "view" | "following" | "help";

export const HOME_ACTIONS: readonly HomeAction[] = ["search", "launch", "blast", "swap", "portfolio", "sound", "pay", "view", "following", "help"];

export const HOME_ACTION_NAME: Readonly<Record<HomeAction, string>> = {
  search: "Search",
  launch: "Launch",
  blast: "Blast mode",
  swap: "Swap",
  portfolio: "Portfolio",
  sound: "Sound",
  pay: "SUI / USDC",
  view: "List / Grid",
  following: "Following",
  help: "Shortcuts",
};

export type HomeHotkeys = Readonly<{
  actions: Readonly<Record<HomeAction, string>>;
  tabs: Readonly<Record<DesktopHomeTab, string>>;
}>;

/** The board's keys; Reset goes back to them. */
export const DEFAULT_HOTKEYS: HomeHotkeys = {
  // E was the Following tab's key; it now opens Trending with the Following chip on.
  actions: { search: "/", launch: "L", blast: "B", swap: "S", portfolio: "P", sound: "M", pay: "U", view: "G", following: "E", help: "?" },
  tabs: DESKTOP_TAB_KEYS,
};

/**
 * The tab keys after a move: the same keys, dealt again left to right.
 *
 * A key belongs to a place in the strip, not to a tab. Carried by the tab, moving Posts to the
 * front left the strip reading R Q W E, and a reader pressing Q to reach the first tab landed on
 * the second. Dealt by place, the first tab is always the first key, whichever tab that now is,
 * and a reader who set their own keys keeps them in the order they put them in.
 */
export function keysInOrder(
  order: readonly DesktopHomeTab[],
  next: readonly DesktopHomeTab[],
  keys: Readonly<Record<DesktopHomeTab, string>>,
): Readonly<Record<DesktopHomeTab, string>> {
  const places = order.map((tab) => keys[tab]);
  const dealt = { ...keys };
  for (const [index, tab] of next.entries()) dealt[tab] = places[index] ?? keys[tab];
  return dealt;
}

/** A row in the Shortcuts dialog: `a:` an action, `t:` a tab. */
export type HotkeyId = `a:${HomeAction}` | `t:${DesktopHomeTab}`;

export function hotkeyName(id: HotkeyId): string {
  const rest = id.slice(2);
  return id.startsWith("t:") ? DESKTOP_TAB_NAME[rest as DesktopHomeTab] : HOME_ACTION_NAME[rest as HomeAction];
}

/** `aria-keyshortcuts` for a key: "?" needs Shift. */
export function keyShortcuts(key: string): string {
  return key === "?" ? "Shift+?" : key;
}

function flat(keys: HomeHotkeys): Map<HotkeyId, string> {
  const all = new Map<HotkeyId, string>();
  for (const [id, key] of Object.entries(keys.actions)) all.set(`a:${id as HomeAction}`, key);
  for (const [id, key] of Object.entries(keys.tabs)) all.set(`t:${id as DesktopHomeTab}`, key);
  return all;
}

function unflat(all: Map<HotkeyId, string>): HomeHotkeys {
  const actions = {} as Record<HomeAction, string>;
  const tabs = {} as Record<DesktopHomeTab, string>;
  for (const [id, key] of all) {
    if (id.startsWith("a:")) actions[id.slice(2) as HomeAction] = key;
    else tabs[id.slice(2) as DesktopHomeTab] = key;
  }
  return { actions, tabs };
}

export function hotkeyOf(keys: HomeHotkeys, id: HotkeyId): string {
  return flat(keys).get(id) ?? "";
}

/** True while any key differs from the reset keys. */
export function hotkeysChanged(keys: HomeHotkeys, resetKeys: HomeHotkeys): boolean {
  const now = flat(keys);
  return [...flat(resetKeys)].some(([id, key]) => now.get(id) !== key);
}

const LETTER_OR_DIGIT = /^[A-Z0-9]$/;
const ACTION_KEY = /^[A-Z0-9/?.,;'[\]\\=`-]$/;

export type HotkeyChange = Readonly<{ keys: HomeHotkeys; said: string }> | Readonly<{ why: string }>;

/**
 * Gives `id` the pressed key (`event.key`, upper-cased here). A tab takes a letter or a digit,
 * an action also a symbol; Alt is refused. The key's holder takes `id`'s old key, unless that
 * would put a symbol on a tab. `said` is the status line.
 */
export function setHotkey(keys: HomeHotkeys, id: HotkeyId, pressed: string, alt = false): HotkeyChange {
  const key = pressed.length === 1 ? pressed.toUpperCase() : "";
  const tab = id.startsWith("t:");
  if (alt || !(tab ? LETTER_OR_DIGIT : ACTION_KEY).test(key)) {
    return { why: tab ? "Use a letter or a number" : "Use a letter, number or symbol" };
  }
  const all = flat(keys);
  const old = all.get(id) ?? "";
  if (old === key) return { keys, said: `${hotkeyName(id)} stays ${key}` };
  const holder = [...all].find(([other, held]) => other !== id && held === key)?.[0];
  if (holder?.startsWith("t:") && !LETTER_OR_DIGIT.test(old)) {
    return { why: `${key} is ${hotkeyName(holder)}. Pick another key` };
  }
  all.set(id, key);
  if (holder) all.set(holder, old);
  const said = `${hotkeyName(id)} is now ${key}${holder ? `. ${hotkeyName(holder)} is now ${old}` : ""}`;
  return { keys: unflat(all), said };
}
