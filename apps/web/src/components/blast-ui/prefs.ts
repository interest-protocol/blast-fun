import { SHELL_STATUS_DARK, SHELL_STATUS_LIGHT } from "../../lib/site-theme-colors.generated.ts";

/**
 * The shell's per-device preferences (canonical UI §1, tokens.md §1): the
 * theme, the hidden amounts and the hidden small balances. They live in `localStorage` under the prototype's keys, as JSON,
 * and never reach the server. The page root (`[data-blast-ui]`) carries them
 * as data attributes, which the CSS reads; `SHELL_PREFS_BOOT_SCRIPT` sets
 * those attributes before the first paint, so a stored theme never flashes
 * the default first.
 */

/** Every palette by the theme it belongs to; the first of each is what a new visitor gets. */
export const HOME_PALETTES: Readonly<Record<"dark" | "light", readonly string[]>> = {
  dark: ["blast", "sui", "solana", "dracula", "night-owl", "cobalt2", "tokyo-night", "one-dark", "monokai", "solarized-dark", "ember"],
  light: ["sui-coins", "ethereum", "bitcoin"],
};

/** The saved palette when it belongs to the theme on screen, else that theme's first. `bootShellPrefs` applies the same rule. */
export function homePalette(saved: string | null, dark: boolean): string {
  const own = dark ? HOME_PALETTES.dark : HOME_PALETTES.light;
  return saved !== null && own.includes(saved) ? saved : own[0]!;
}

export type ThemeSetting = "system" | "light" | "dark";

export const THEME_SETTINGS: readonly ThemeSetting[] = ["system", "light", "dark"];

export type ShellPrefs = Readonly<{
  theme: ThemeSetting;
  /** The privacy eye: balances read `••••`. */
  amountsHidden: boolean;
  /** Omit holdings below one whole coin from lists, without changing totals. */
  hideSmallBalances: boolean;
  /** The coin page's trades sit beside its chart, where the window has the room. */
  tradesBeside: boolean;
  /** How wide that list was dragged, and how tall the table under the chart, in rem. Null until the reader drags one. */
  tradesWidth: number | null;
  tableHeight: number | null;
  /** Not a choice: the last listed coin's stream answered with buys and sells, so the next one's page opens with their place over the ticket. */
  coinFlow: boolean;
}>;

/** How far each edge drags, in rem. `bootShellPrefs` repeats them. */
export const TABLE_LIMITS = Object.freeze({
  tradesWidth: { min: 16, max: 36, start: 18 },
  tableHeight: { min: 16, max: 60, start: 30 },
});

export type ShellPrefName = keyof ShellPrefs;

/** Storage keys, as the prototype names them. */
export const SHELL_PREF_KEYS: Readonly<Record<ShellPrefName, string>> = {
  theme: "blast.theme",
  amountsHidden: "blast.hideBal",
  hideSmallBalances: "blast.hideSmallBalances",
  tradesBeside: "blast.tradesBeside",
  tradesWidth: "blast.tradesWidth",
  tableHeight: "blast.tableHeight",
  coinFlow: "blast.coinFlow",
};

/** What the server renders: nothing is known about the device yet. */
export const DEFAULT_SHELL_PREFS: ShellPrefs = Object.freeze({
  theme: "dark",
  amountsHidden: false,
  hideSmallBalances: true,
  tradesBeside: false,
  tradesWidth: null,
  tableHeight: null,
  coinFlow: false,
});

export type PrefStorage = Pick<Storage, "getItem" | "setItem">;

function stored(storage: PrefStorage | null, key: string): unknown {
  try {
    const raw = storage?.getItem(key);
    return raw === null || raw === undefined ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isTheme(value: unknown): value is ThemeSetting {
  return value === "system" || value === "light" || value === "dark";
}

/** A dragged size this device may use: a number within the limits, else none. */
function draggedSize(name: keyof typeof TABLE_LIMITS, value: unknown): number | null {
  const { min, max } = TABLE_LIMITS[name];
  return typeof value === "number" && value >= min && value <= max ? value : null;
}

/** The device's preferences. Missing or unreadable values fall back to the defaults. */
export function readShellPrefs(storage: PrefStorage | null): ShellPrefs {
  const theme = stored(storage, SHELL_PREF_KEYS.theme);
  const amountsHidden = stored(storage, SHELL_PREF_KEYS.amountsHidden);
  return {
    theme: isTheme(theme) ? theme : DEFAULT_SHELL_PREFS.theme,
    amountsHidden: amountsHidden === true,
    hideSmallBalances: stored(storage, SHELL_PREF_KEYS.hideSmallBalances) !== false,
    tradesBeside: stored(storage, SHELL_PREF_KEYS.tradesBeside) === true,
    tradesWidth: draggedSize("tradesWidth", stored(storage, SHELL_PREF_KEYS.tradesWidth)),
    tableHeight: draggedSize("tableHeight", stored(storage, SHELL_PREF_KEYS.tableHeight)),
    coinFlow: stored(storage, SHELL_PREF_KEYS.coinFlow) === true,
  };
}

/** Remembers one preference on this device; storage that refuses keeps it for this page only. */
export function writeShellPref<K extends ShellPrefName>(storage: PrefStorage | null, name: K, value: ShellPrefs[K]): void {
  try {
    storage?.setItem(SHELL_PREF_KEYS[name], JSON.stringify(value));
  } catch {
    // Storage unavailable (private mode, quota): the page keeps the value in memory.
  }
}

/**
 * The page root's attributes for `prefs`. `data-theme` is set only for an
 * explicit light or dark choice, so `system` follows `prefers-color-scheme`.
 */
export function shellPrefAttributes(prefs: ShellPrefs): Readonly<Record<string, string | null>> {
  return {
    "data-theme": prefs.theme === "system" ? null : prefs.theme,
    "data-theme-setting": prefs.theme,
    "data-amounts": prefs.amountsHidden ? "hidden" : "shown",
    "data-small-balances": prefs.hideSmallBalances ? "hidden" : "shown",
    "data-trades-beside": prefs.tradesBeside ? "" : null,
    "data-trades-width": prefs.tradesWidth === null ? null : String(prefs.tradesWidth),
    "data-table-height": prefs.tableHeight === null ? null : String(prefs.tableHeight),
    "data-coin-flow-place": prefs.coinFlow ? "" : null,
  };
}

/** Puts the preferences on the page root: attributes for the CSS, and the dragged sizes as lengths it can use. */
export function applyShellPrefs(root: HTMLElement, prefs: ShellPrefs): void {
  for (const [name, value] of Object.entries(shellPrefAttributes(prefs))) {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
  for (const name of ["tradesWidth", "tableHeight"] as const) {
    const size = prefs[name];
    if (size === null) root.style.removeProperty(TABLE_SIZE_VARS[name]);
    else root.style.setProperty(TABLE_SIZE_VARS[name], size + "rem");
  }
}

/** Where the CSS reads the dragged sizes. */
export const TABLE_SIZE_VARS = Object.freeze({ tradesWidth: "--trades-width", tableHeight: "--table-height" });

/** Reads the preferences back from a root's attributes (the client's source of truth after boot). */
export function shellPrefsFromAttributes(read: (name: string) => string | null): ShellPrefs {
  const theme = read("data-theme-setting");
  return {
    theme: isTheme(theme) ? theme : DEFAULT_SHELL_PREFS.theme,
    amountsHidden: read("data-amounts") === "hidden",
    hideSmallBalances: read("data-small-balances") !== "shown",
    tradesBeside: read("data-trades-beside") !== null,
    tradesWidth: draggedSize("tradesWidth", Number(read("data-trades-width"))),
    tableHeight: draggedSize("tableHeight", Number(read("data-table-height"))),
    coinFlow: read("data-coin-flow-place") !== null,
  };
}

/** The status bar palette for pages inside the Blast shell. */
export const THEME_COLOR = Object.freeze({
  light: SHELL_STATUS_LIGHT,
  dark: SHELL_STATUS_DARK,
});

/**
 * Points every `theme-color` meta at the Blast UI's status bar colour: the
 * chosen theme's, or the system scheme's under `system`. The colour the
 * document arrived with (the launchpad's) is remembered on the tag, so
 * `restoreThemeColor` can give it back when no Blast UI page is on screen.
 */
export function syncThemeColor(doc: Document, theme: ThemeSetting, prefersDark: boolean): void {
  const dark = theme === "dark" || (theme === "system" && prefersDark);
  for (const meta of doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    if (meta.dataset.blastThemeColor === undefined) meta.dataset.blastThemeColor = meta.content;
    meta.content = dark ? THEME_COLOR.dark : THEME_COLOR.light;
  }
}

/** Gives back the colour the document had before a Blast UI page took it over. */
export function restoreThemeColor(doc: Document): void {
  for (const meta of doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const original = meta.dataset.blastThemeColor;
    if (original === undefined) continue;
    meta.content = original;
    delete meta.dataset.blastThemeColor;
  }
}

/** "System", "Light" or "Dark". */
export function themeLabel(theme: ThemeSetting): string {
  return theme[0]!.toUpperCase() + theme.slice(1);
}

/**
 * Runs inline as the first child of the page root, before anything paints:
 * it copies the stored preferences onto the root. Self-contained on purpose
 * (it is serialised into the page); `prefs.test.ts` runs the serialised
 * script against `readShellPrefs` and `shellPrefAttributes`.
 */
function bootShellPrefs(
  root: HTMLElement,
  storage: PrefStorage | null,
  width: number,
  palettes: Readonly<Record<"light" | "dark", readonly string[]>>,
  statusColors: Readonly<Record<"light" | "dark", string>>,
): void {
  const read = (key: string): unknown => {
    try {
      const raw = storage ? storage.getItem(key) : null;
      return raw === null ? undefined : JSON.parse(raw);
    } catch {
      return undefined;
    }
  };
  const theme = read("blast.theme");
  const setting = theme === "light" || theme === "dark" || theme === "system" ? theme : "dark";
  if (setting === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", setting);
  root.setAttribute("data-theme-setting", setting);
  const applyThemeColor = () => {
    // The status bar follows the theme from the first paint too (`syncThemeColor`).
    const scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    const dark = setting === "dark" || (setting === "system" && scheme?.matches === true);
    // As `homePalette` decides after hydration, so the first paint is the last one.
    const own = dark ? palettes.dark : palettes.light;
    let palette: string | null = null;
    try {
      palette = storage?.getItem("blast.home.palette") ?? null;
    } catch { /* Optional storage. */ }
    root.setAttribute("data-applied-palette", palette !== null && own.includes(palette) ? palette : own[0]!);
    const metas = root.ownerDocument?.querySelectorAll?.('meta[name="theme-color"]') ?? [];
    for (const meta of Array.from(metas) as HTMLMetaElement[]) {
      if (meta.dataset.blastThemeColor === undefined) meta.dataset.blastThemeColor = meta.content;
      meta.content = dark ? statusColors.dark : statusColors.light;
    }
  };
  applyThemeColor();
  root.setAttribute("data-amounts", read("blast.hideBal") === true ? "hidden" : "shown");
  root.setAttribute("data-small-balances", read("blast.hideSmallBalances") !== false ? "hidden" : "shown");
  // The coin page's table opens where and as large as it was left (`applyShellPrefs`).
  if (read("blast.tradesBeside") === true) root.setAttribute("data-trades-beside", "");
  const dragged = (name: string, size: unknown, max: number) => {
    if (typeof size !== "number" || !(size >= 16 && size <= max)) return;
    root.setAttribute("data-" + name, String(size));
    root.style.setProperty("--" + name, size + "rem");
  };
  dragged("trades-width", read("blast.tradesWidth"), 36);
  dragged("table-height", read("blast.tableHeight"), 60);
  if (read("blast.coinFlow") === true) root.setAttribute("data-coin-flow-place", "");

  // A reload can paint the market before React knows whether the account has a position.
  // Consume the tab's last measurements once, never on a new visit or after a resize.
  const restoreCoinLayout = () => {
    try {
      const raw = window.sessionStorage.getItem("blast.coinLayout");
      if (!raw) return;
      window.sessionStorage.removeItem("blast.coinLayout");
      const navigation = window.performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (navigation?.type !== "reload" || !root.ownerDocument.location.pathname.startsWith("/coin/")) return;
      const saved = JSON.parse(raw);
      const age = Date.now() - saved.at;
      if (saved.width !== width || !Number.isFinite(age) || age < 0 || age > 30_000) return;
      const height = saved.position;
      if (!Number.isFinite(height) || height <= 0 || height > 4096) return;
      root.style.setProperty("--coin-position-height", height + "px");
      root.setAttribute("data-restore-position", "");
    } catch { /* Storage can be unavailable or malformed. */ }
  };
  restoreCoinLayout();
}

/** The inline boot script (needs the request's CSP nonce). */
export const SHELL_PREFS_BOOT_SCRIPT = `(${bootShellPrefs.toString()})(document.currentScript.parentElement,(function(){try{return window.localStorage}catch(e){return null}})(),window.innerWidth,${JSON.stringify(HOME_PALETTES)},${JSON.stringify(THEME_COLOR)});`;
