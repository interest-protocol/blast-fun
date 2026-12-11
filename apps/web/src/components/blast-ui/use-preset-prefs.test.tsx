import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { parsePresetPrefs, presetPrefsCookieLine, PRESET_DEFAULT_PREFS, PRESET_PREFS_COOKIE, type PresetPrefs } from "./preset-prefs.ts";
import { PresetPrefsProvider, usePresetPrefs, type PresetStore } from "./use-preset-prefs.tsx";

const COOKIE_VALUE = new RegExp(`${PRESET_PREFS_COOKIE.replace(/\./g, "\\.")}=([^;]*)`);

/**
 * A tab holding the shell's preset: a jsdom document whose cookie writes are recorded, and a probe
 * that exposes what the header would show and what ⚡ would spend.
 */
function freshTab(cookie: (write: (line: string) => void, read: () => string) => PropertyDescriptor = (write, read) => ({ get: read, set: write })) {
  const dom = new JSDOM("<div id=\"mount\"></div>", { url: "https://blast.test/", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const real = Object.getOwnPropertyDescriptor(dom.window.Document.prototype, "cookie")!;
  const writes: string[] = [];
  const write = (line: string) => { writes.push(line); real.set!.call(dom.window.document, line); };
  const read = () => real.get!.call(dom.window.document) as string;
  Object.defineProperty(dom.window.document, "cookie", { configurable: true, ...cookie(write, read) });
  const view = { seen: PRESET_DEFAULT_PREFS as PresetPrefs, update: (() => {}) as PresetStore[1] };
  function Probe() {
    [view.seen, view.update] = usePresetPrefs();
    return null;
  }
  const mount = dom.window.document.getElementById("mount")!;
  const root = createRoot(mount);
  return {
    view, writes, dom,
    /** Another tab's write, straight to the cookie. */
    otherTab: (prefs: PresetPrefs) => real.set!.call(dom.window.document, presetPrefsCookieLine(prefs, true)),
    stored: () => parsePresetPrefs(read().match(COOKIE_VALUE)?.[1]),
    render: (initial: PresetPrefs) => act(async () => root.render(<PresetPrefsProvider initial={initial}><Probe /></PresetPrefsProvider>)),
    close: async () => {
      await act(async () => root.unmount());
      dom.window.close();
    },
  };
}

/** `amounts[pay]` is `amount`: a preset that failed this would spend a figure the trader never paired with that coin. */
const coherent = (prefs: PresetPrefs) => assert.equal(prefs.amounts[prefs.pay], prefs.amount, `${prefs.amount} ${prefs.pay}`);

const USDC_100: PresetPrefs = { pay: "usdc", amount: "100", amounts: { sui: "1", usdc: "100" }, slippageBps: 100 };

test("the preset is one choice: a press stores this screen's coin, amount and slippage together, never another tab's coin with this tab's amount", async () => {
  const tab = freshTab();
  const { view } = tab;
  try {
    tab.otherTab(USDC_100);
    await tab.render(USDC_100);
    // Another tab flips to SUI with its own amount and slippage; this tab taps the 50 preset.
    tab.otherTab({ pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300 });
    await act(async () => view.update((now) => ({ ...now, amount: "50", amounts: { ...now.amounts, usdc: "50" } })));
    const stored = tab.stored();
    assert.deepEqual([stored.pay, stored.amount, stored.slippageBps], ["usdc", "50", 100], "this tab's coin, amount and slippage, never 50 SUI");
    coherent(stored);
    assert.deepEqual([view.seen.pay, view.seen.amount], ["usdc", "50"], "the header spends what it shows");
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("a tab coming back into view takes another tab's newer preset whole", async () => {
  const tab = freshTab();
  const { view, dom } = tab;
  try {
    tab.otherTab(USDC_100);
    await tab.render(USDC_100);
    tab.otherTab({ pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300 });
    const writes = tab.writes.length;
    await act(async () => dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.slippageBps], ["sui", "7", 300]);
    coherent(view.seen);
    assert.equal(tab.writes.length, writes, "coming back into view writes nothing");
  } finally {
    await tab.close();
  }
});

test("a window gaining focus takes another tab's newer preset", async () => {
  const tab = freshTab();
  const { view, dom } = tab;
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    tab.otherTab({ ...PRESET_DEFAULT_PREFS, amount: "7", amounts: { ...PRESET_DEFAULT_PREFS.amounts, sui: "7" } });
    await act(async () => dom.window.dispatchEvent(new dom.window.Event("focus")));
    assert.equal(view.seen.amount, "7");
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("a reader who has never set a preset gains no cookie, so the edge keeps caching for them", async () => {
  // A cookie beyond the gate's takes a response off the public cache (`cache-policy.ts`), and the
  // page cache likewise, so the provider must never seed one: it writes on a real change only.
  const tab = freshTab();
  const { view, dom } = tab;
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    await act(async () => dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    await act(async () => dom.window.dispatchEvent(new dom.window.Event("focus")));
    assert.equal(tab.writes.length, 0, "mounting, focus and coming back into view write nothing");
    assert.equal(dom.window.document.cookie, "", "a first-time reader carries no preset cookie");
    // A press that lands on the figures already shown is not a change either.
    await act(async () => view.update((now) => ({ ...now })));
    assert.equal(tab.writes.length, 0, "a press that changes nothing writes nothing");
    assert.equal(dom.window.document.cookie, "");
  } finally {
    await tab.close();
  }
});

test("the first mount takes a stored preset that differs from the server's, without writing", async () => {
  const tab = freshTab();
  const { view } = tab;
  try {
    tab.otherTab({ ...PRESET_DEFAULT_PREFS, amount: "7", amounts: { ...PRESET_DEFAULT_PREFS.amounts, sui: "7" } });
    await tab.render(PRESET_DEFAULT_PREFS);
    assert.deepEqual([view.seen.pay, view.seen.amount], ["sui", "7"], "the header shows the preset ⚡ will spend");
    coherent(view.seen);
    assert.equal(tab.writes.length, 0, "adopting on mount writes nothing");
  } finally {
    await tab.close();
  }
});

test("another tab writing between this tab's write and its read: the header takes that preset whole", async () => {
  const theirs: PresetPrefs = { pay: "usdc", amount: "100", amounts: { sui: "2", usdc: "100" }, slippageBps: 300 };
  let race = false;
  const tab = freshTab((write, read) => ({
    get: read,
    set: (line: string) => {
      write(line);
      if (race) { race = false; write(presetPrefsCookieLine(theirs, true)); }
    },
  }));
  const { view } = tab;
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    race = true;
    await act(async () => view.update((now) => ({ ...now, amount: "50", amounts: { ...now.amounts, sui: "50" } })));
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.slippageBps], ["usdc", "100", 300], "the stored preset, never 50 of the other coin");
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("a cookie the browser drops: the preset holds for the visit instead of falling back to the defaults", async () => {
  const tab = freshTab((_write, read) => ({ get: read, set: () => {} }));
  const { view, dom } = tab;
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    await act(async () => view.update((now) => ({ ...now, pay: "usdc", amount: "100", amounts: { ...now.amounts, usdc: "100" } })));
    await act(async () => dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    await act(async () => dom.window.dispatchEvent(new dom.window.Event("focus")));
    assert.deepEqual([view.seen.pay, view.seen.amount], ["usdc", "100"]);
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("a cookie that cannot be read or written: the preset holds for the visit and nothing throws", async () => {
  const blocked = () => { throw new Error("SecurityError"); };
  const tab = freshTab(() => ({ get: blocked, set: blocked }));
  const { view } = tab;
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    await act(async () => view.update((now) => ({ ...now, pay: "usdc", amount: "100", amounts: { ...now.amounts, usdc: "100" } })));
    assert.deepEqual([view.seen.pay, view.seen.amount], ["usdc", "100"]);
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("back at the defaults the preset cookie goes, so the reader carries none", async () => {
  const tab = freshTab();
  const { view } = tab;
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    await act(async () => view.update((now) => ({ ...now, amount: "7", amounts: { ...now.amounts, sui: "7" } })));
    assert.notEqual(tab.dom.window.document.cookie, "");
    await act(async () => view.update(() => PRESET_DEFAULT_PREFS));
    assert.match(tab.writes.at(-1)!, new RegExp(`^${PRESET_PREFS_COOKIE.replace(/\./g, "\\.")}=; Max-Age=0; Path=/; SameSite=Lax; Secure$`));
    assert.equal(tab.dom.window.document.cookie, "", "back at the defaults, the reader carries no preset cookie");
  } finally {
    await tab.close();
  }
});
