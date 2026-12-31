import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import {
  applyShellPrefs,
  DEFAULT_SHELL_PREFS,
  HOME_PALETTES,
  homePalette,
  type PrefStorage,
  readShellPrefs,
  restoreThemeColor,
  SHELL_PREF_KEYS,
  SHELL_PREFS_BOOT_SCRIPT,
  shellPrefAttributes,
  shellPrefsFromAttributes,
  syncThemeColor,
  THEME_COLOR,
  THEME_SETTINGS,
  themeLabel,
  writeShellPref,
} from "./prefs.ts";

function memory(entries: Record<string, string> = {}): PrefStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(entries));
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

/** Runs the serialised boot script against a fake root, as the browser does before the first paint. */
function boot(storage: PrefStorage | null, width: number, pathname = "", prefersDark = false, sizes = new Map<string, string>()): Map<string, string> {
  const attributes = new Map<string, string>([["data-theme", "stale"]]);
  const root = {
    ownerDocument: { location: { pathname } },
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
    style: { setProperty: (name: string, value: string) => void sizes.set(name, value) },
  };
  const window = {
    innerWidth: width,
    get localStorage() {
      if (storage === null) throw new Error("SecurityError");
      return storage;
    },
  };
  runInNewContext(SHELL_PREFS_BOOT_SCRIPT, { window, document: { currentScript: { parentElement: root } }, matchMedia: () => ({ matches: prefersDark }) });
  return attributes;
}

test("Home has the saved palette before hydration and chooses dark on a fresh visit", () => {
  assert.equal(readShellPrefs(memory()).theme, "dark");
  assert.equal(boot(memory(), 390, "/leaderboard").get("data-theme-setting"), "dark");
  assert.equal(boot(memory({ "blast.theme": '"light"' }), 390, "/").get("data-theme-setting"), "light");
  assert.equal(boot(memory(), 390, "/").get("data-theme"), "dark");
  assert.equal(boot(memory(), 390, "/").get("data-applied-palette"), "blast");
  assert.equal(boot(memory({ "blast.theme": '"light"' }), 390, "/").get("data-applied-palette"), "sui-coins");
  assert.equal(boot(memory({ "blast.home.palette": "night-owl" }), 1280, "/").get("data-applied-palette"), "night-owl");
  // Daylight was the first light theme until Sui Coins took its place: whoever saved it gets Sui Coins, from the first paint.
  const onDaylight = memory({ "blast.theme": '"light"', "blast.home.palette": "daylight" });
  assert.equal(boot(onDaylight, 390, "/").get("data-applied-palette"), "sui-coins");
  assert.equal(homePalette("daylight", false), "sui-coins");
});

test("the first paint and the hydrated page agree on the palette: any saved name, any theme, either system scheme", () => {
  const saved = [null, "", "retired-palette", "Blast", ...HOME_PALETTES.dark, ...HOME_PALETTES.light];
  for (const palette of saved) for (const theme of ["dark", "light", "system"]) for (const prefersDark of [true, false]) {
    const stored = memory({ "blast.theme": JSON.stringify(theme), ...(palette === null ? {} : { "blast.home.palette": palette }) });
    const dark = theme === "dark" || (theme === "system" && prefersDark);
    const first = boot(stored, 1440, "/", prefersDark).get("data-applied-palette");
    assert.equal(first, homePalette(palette, dark), `${palette} ${theme} ${prefersDark}`);
    assert.ok(HOME_PALETTES[dark ? "dark" : "light"].includes(first!), `${first} suits the theme`);
  }
});

test("every app route starts with Home’s palette before hydration", () => {
  for (const route of ["/", "/leaderboard", "/vesting", "/@kai", "/airdrop", "/coin/test", "/launch"]) {
    for (const palette of ["blast", "sui-coins", "sui", "solana", "ethereum", "bitcoin", "dracula", "night-owl", "cobalt2", "tokyo-night", "one-dark", "monokai", "solarized-dark", "ember"]) {
      const scheme = ["sui-coins", "bitcoin", "ethereum"].includes(palette) ? "light" : "dark";
      const stored = memory({ "blast.theme": JSON.stringify(scheme), "blast.home.palette": palette });
      assert.equal(boot(stored, 1440, route).get("data-applied-palette"), palette, route);
    }
  }
});

test("Home restores chain palettes only in the matching color scheme", () => {
  for (const id of ["bitcoin", "ethereum", "sui", "solana"]) {
    const light = id === "bitcoin" || id === "ethereum";
    const saved = (scheme: string) => boot(memory({
      "blast.theme": JSON.stringify(scheme), "blast.home.palette": id,
    }), 390, "/").get("data-applied-palette");
    assert.equal(saved("light"), light ? id : "sui-coins");
    assert.equal(saved("dark"), light ? "blast" : id);
  }
});

test("UI-01: the theme persists per device as the prototype stores it (blast.theme, JSON), and junk uses Blast Original", () => {
  const storage = memory();
  for (const theme of ["light", "dark", "system"] as const) {
    writeShellPref(storage, "theme", theme);
    assert.equal(storage.data.get("blast.theme"), JSON.stringify(theme));
    assert.equal(readShellPrefs(storage).theme, theme);
  }
  for (const junk of ["sepia", "{", "1", '"Dark"']) assert.equal(readShellPrefs(memory({ "blast.theme": junk })).theme, "dark", junk);
});

test("UI-01: the privacy eye is remembered; anything but true is off", () => {
  const storage = memory();
  writeShellPref(storage, "amountsHidden", true);
  assert.equal(storage.data.get(SHELL_PREF_KEYS.amountsHidden), "true");
  assert.deepEqual(readShellPrefs(storage), { theme: "dark", amountsHidden: true, hideSmallBalances: true, tradesBeside: false, tradesWidth: null, tableHeight: null, coinFlow: false });
  assert.equal(readShellPrefs(memory({ "blast.hideBal": '"true"' })).amountsHidden, false);
});

test("UI-01: storage that refuses writes never throws (the page keeps the value in memory)", () => {
  const refusing: PrefStorage = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.doesNotThrow(() => writeShellPref(refusing, "theme", "dark"));
  assert.deepEqual(readShellPrefs(refusing), DEFAULT_SHELL_PREFS);
});

test("UI-01: the root's attributes carry the preferences; system leaves data-theme off so prefers-color-scheme decides", () => {
  assert.deepEqual(shellPrefAttributes({ ...DEFAULT_SHELL_PREFS, theme: "system" }), {
    "data-theme": null,
    "data-theme-setting": "system",
    "data-amounts": "shown",
    "data-small-balances": "hidden",
    "data-trades-beside": null,
    "data-trades-width": null,
    "data-table-height": null,
    "data-coin-flow-place": null,
  });
  const prefs = { theme: "dark", amountsHidden: true, hideSmallBalances: true, tradesBeside: true, tradesWidth: 24.5, tableHeight: null, coinFlow: false } as const;
  const attributes = shellPrefAttributes(prefs);
  assert.equal(attributes["data-theme"], "dark");
  assert.deepEqual(shellPrefsFromAttributes((name) => attributes[name] ?? null), prefs);
});

test("UI-01: the boot script (no flash) applies exactly what readShellPrefs reads, for every stored combination", () => {
  const cases = [undefined, '"light"', '"dark"', '"system"', "junk"].flatMap((theme) =>
    [undefined, "true", "false", "1"].flatMap((hidden) => [undefined, "true", "false"].flatMap((small) => [undefined, "true", "false"].map((flow) => ({ theme, hidden, small, flow })))));
  for (const { theme, hidden, small, flow } of cases) {
    const entries: Record<string, string> = {};
    if (theme) entries["blast.theme"] = theme;
    if (hidden) entries["blast.hideBal"] = hidden;
    if (small) entries["blast.hideSmallBalances"] = small;
    if (flow) entries["blast.coinFlow"] = flow;
    const storage = memory(entries);
    const expected = Object.entries(shellPrefAttributes(readShellPrefs(storage))).filter(([, value]) => value !== null);
    const actual = boot(storage, 1440);
    actual.delete("data-applied-palette");
    assert.deepEqual(Object.fromEntries(actual), Object.fromEntries(expected), `${theme} ${hidden} ${small} ${flow}`);
  }
  // Blocked storage: the defaults, and a stale data-theme is replaced.
  assert.deepEqual(Object.fromEntries(boot(null, 1024)), {
    ...Object.fromEntries(Object.entries(shellPrefAttributes(readShellPrefs(null))).filter(([, value]) => value !== null)),
    "data-applied-palette": "blast",
  });
});

test("UI-01: the theme control names each setting", () => {
  assert.deepEqual(THEME_SETTINGS.map(themeLabel), ["System", "Light", "Dark"]);
});

/** A `<meta name="theme-color">` as the sync reads and writes it. */
function fakeMeta(content: string) {
  return { content, dataset: {} as Record<string, string | undefined> };
}

/** A document holding `metas`, as the only thing the sync queries. */
function fakeDoc(metas: ReturnType<typeof fakeMeta>[]) {
  return { querySelectorAll: (selector: string) => (selector === 'meta[name="theme-color"]' ? metas : []) } as unknown as Document;
}

test("R3-02: the status bar follows the chosen theme, and the page's own colour comes back after", () => {
  const meta = fakeMeta("#10171e");
  const doc = fakeDoc([meta]);
  syncThemeColor(doc, "dark", false);
  assert.equal(meta.content, THEME_COLOR.dark);
  assert.equal(meta.dataset.blastThemeColor, "#10171e", "the launchpad's colour is remembered once");
  syncThemeColor(doc, "light", true);
  assert.equal(meta.content, THEME_COLOR.light, "the choice wins over the system scheme");
  syncThemeColor(doc, "system", true);
  assert.equal(meta.content, THEME_COLOR.dark, "system follows prefers-color-scheme");
  syncThemeColor(doc, "system", false);
  assert.equal(meta.content, THEME_COLOR.light);
  assert.equal(meta.dataset.blastThemeColor, "#10171e", "still the first colour, not an overwritten one");
  restoreThemeColor(doc);
  assert.equal(meta.content, "#10171e");
  assert.equal(meta.dataset.blastThemeColor, undefined);
  assert.doesNotThrow(() => restoreThemeColor(doc), "a document already given back is left alone");
  assert.equal(meta.content, "#10171e");
  assert.deepEqual(THEME_COLOR, { light: "#f8f9fd", dark: "#0b0a0f" }, "the two page backgrounds, as the reference's metas carry them");
});

test("R3-02: the boot script sets the status bar before the first paint, for every theme", () => {
  for (const [stored, systemDark, expected] of [
    ['"dark"', false, THEME_COLOR.dark],
    ['"light"', true, THEME_COLOR.light],
    ['"system"', true, THEME_COLOR.dark],
    ['"system"', false, THEME_COLOR.light],
    [undefined, true, THEME_COLOR.dark],
    [undefined, false, THEME_COLOR.dark],
  ] as const) {
    const meta = fakeMeta("#10171e");
    const attributes = new Map<string, string>();
    const root = {
      setAttribute: (name: string, value: string) => void attributes.set(name, value),
      removeAttribute: (name: string) => void attributes.delete(name),
      ownerDocument: fakeDoc([meta]),
    };
    const entries = new Map<string, string>(stored ? [["blast.theme", stored]] : []);
    const window = { innerWidth: 1440, localStorage: { getItem: (key: string) => entries.get(key) ?? null, setItem: () => undefined } };
    runInNewContext(SHELL_PREFS_BOOT_SCRIPT, {
      window,
      document: { currentScript: { parentElement: root } },
      matchMedia: (query: string) => ({ matches: query.includes("dark") && systemDark }),
    });
    assert.equal(meta.content, expected, `${String(stored)} ${systemDark}`);
    assert.equal(meta.dataset.blastThemeColor, "#10171e");
  }
});

test("R3-02: a page without a theme-color meta, or without matchMedia, still boots", () => {
  const attributes = new Map<string, string>();
  const root = {
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
    ownerDocument: {},
  };
  const window = { innerWidth: 1440, localStorage: { getItem: () => null, setItem: () => undefined } };
  assert.doesNotThrow(() =>
    runInNewContext(SHELL_PREFS_BOOT_SCRIPT, { window, document: { currentScript: { parentElement: root } } }));
  assert.equal(attributes.get("data-theme-setting"), "dark", "the preferences are still applied");
});

test("small balances are hidden by default, can be shown, and survive boot and attribute roundtrips", () => {
  const storage = memory();
  assert.equal(readShellPrefs(storage).hideSmallBalances, true);
  writeShellPref(storage, "hideSmallBalances", false);
  const prefs = readShellPrefs(storage);
  assert.equal(prefs.hideSmallBalances, false);
  assert.equal(boot(storage, 1440).get("data-small-balances"), "shown");
  const attributes = shellPrefAttributes(prefs);
  assert.equal(shellPrefsFromAttributes(name => attributes[name] ?? null).hideSmallBalances, false);
});

test("the coin table opens beside the chart and as large as it was left, before the first paint", () => {
  for (const [beside, width, height] of [["true", "24.5", "40"], ["false", "9", "900"], [undefined, '"24"', undefined], ["1", "null", "16"]]) {
    const storage = memory(Object.fromEntries([["blast.tradesBeside", beside], ["blast.tradesWidth", width], ["blast.tableHeight", height]]
      .filter((entry): entry is [string, string] => entry[1] !== undefined)));
    const prefs = readShellPrefs(storage);
    const applied = { attributes: new Map<string, string>(), sizes: new Map<string, string>() };
    applyShellPrefs({
      setAttribute: (name: string, value: string) => void applied.attributes.set(name, value),
      removeAttribute: (name: string) => void applied.attributes.delete(name),
      style: { setProperty: (name: string, value: string) => void applied.sizes.set(name, value), removeProperty: (name: string) => void applied.sizes.delete(name) },
    } as unknown as HTMLElement, prefs);
    const sizes = new Map<string, string>();
    const booted = boot(storage, 1440, "", false, sizes);
    booted.delete("data-applied-palette");
    assert.deepEqual(Object.fromEntries(booted), Object.fromEntries(applied.attributes));
    assert.deepEqual(Object.fromEntries(sizes), Object.fromEntries(applied.sizes));
    assert.deepEqual(shellPrefsFromAttributes(name => booted.get(name) ?? null), prefs);
  }
  assert.deepEqual(readShellPrefs(memory({ "blast.tradesWidth": "24.5", "blast.tableHeight": "900" })), { ...DEFAULT_SHELL_PREFS, tradesWidth: 24.5 });
});

test("only a fresh same-width coin reload reserves the position card's height, once", () => {
  const saved = { at: Date.now(), width: 390, position: 87.125 };
  function reload(hint: unknown, type = "reload", pathname = "/coin/test") {
    const styles = new Map<string, string>();
    const root = {
      ownerDocument: { location: { pathname } }, setAttribute() {}, removeAttribute() {},
      style: { setProperty: (name: string, value: string) => styles.set(name, value) },
    };
    const storage = memory({ "blast.coinLayout": JSON.stringify(hint) });
    const window = {
      innerWidth: 390, performance: { getEntriesByType: () => [{ type }] },
      sessionStorage: { ...storage, removeItem: (key: string) => storage.data.delete(key) },
    };
    runInNewContext(SHELL_PREFS_BOOT_SCRIPT, { window, document: { currentScript: { parentElement: root } } });
    assert.equal(storage.data.size, 0);
    return Object.fromEntries(styles);
  }
  assert.deepEqual(reload(saved), { "--coin-position-height": "87.125px" });
  assert.deepEqual(reload(saved, "navigate"), {});
  assert.deepEqual(reload(saved, "reload", "/"), {});
  assert.deepEqual(reload({ ...saved, width: 1440 }), {});
  assert.deepEqual(reload({ ...saved, at: 1 }), {});
  assert.deepEqual(reload({ ...saved, position: "100" }), {});
  assert.deepEqual(reload({ ...saved, position: -1 }), {});
});
