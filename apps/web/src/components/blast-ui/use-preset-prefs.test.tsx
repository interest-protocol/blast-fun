import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { parsePresetPrefs, presetPrefsCookieLine, DEFAULT_PERCENTS, LEGACY_PRESET_COOKIE, PRESET_DEFAULT_PREFS, PRESET_PREFS_COOKIE, type PresetPrefs } from "./preset-prefs.ts";
import { withPresetQuick } from "./preset-prefs.ts";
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
    /** Home's older cookie, as a reader who set their preset before the move still carries it. */
    oldHomeCookie: (value: string) => real.set!.call(dom.window.document, `${LEGACY_PRESET_COOKIE}=${encodeURIComponent(value)}; Path=/`),
    homeCookie: () => {
      const pair = (real.get!.call(dom.window.document) as string).split("; ").find((part) => part.startsWith(`${LEGACY_PRESET_COOKIE}=`));
      return pair === undefined ? null : JSON.parse(decodeURIComponent(pair.slice(LEGACY_PRESET_COOKIE.length + 1))) as Record<string, unknown>;
    },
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

const USDC_100: PresetPrefs = { pay: "usdc", amount: "100", amounts: { sui: "1", usdc: "100" }, slippageBps: 100, percents: DEFAULT_PERCENTS };

test("the preset is one choice: a press stores this screen's coin, amount and slippage together, never another tab's coin with this tab's amount", async () => {
  const tab = freshTab();
  const { view } = tab;
  try {
    tab.otherTab(USDC_100);
    await tab.render(USDC_100);
    // Another tab flips to SUI with its own amount and slippage; this tab taps the 50 preset.
    tab.otherTab({ pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300, percents: DEFAULT_PERCENTS });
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

test("the percents and the buy are two choices: an old tab that changes one never undoes what another tab saved of the other", async () => {
  const theirs: PresetPrefs = { pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300, percents: [33, 66, 75] };
  for (const [change, expected] of [
    [(now: PresetPrefs) => withPresetQuick(now, { amount: "100", pay: "usdc", slippageBps: 50 }), { ...USDC_100, slippageBps: 50, percents: [33, 66, 75] }],
    [(now: PresetPrefs) => ({ ...now, percents: [now.percents[0], now.percents[1], 90] as const }), { ...theirs, percents: [33, 66, 90] }],
  ] as const) {
    const tab = freshTab();
    try {
      tab.otherTab(USDC_100);
      await tab.render(USDC_100);
      tab.otherTab(theirs);
      await act(async () => tab.view.update(change));
      assert.deepEqual(tab.stored(), expected);
      assert.deepEqual(tab.view.seen, expected, "the tab shows what it stored");
      coherent(tab.stored());
    } finally {
      await tab.close();
    }
  }
});

test("a tab coming back into view takes another tab's newer preset whole", async () => {
  const tab = freshTab();
  const { view, dom } = tab;
  try {
    tab.otherTab(USDC_100);
    await tab.render(USDC_100);
    tab.otherTab({ pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300, percents: DEFAULT_PERCENTS });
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
  const theirs: PresetPrefs = { pay: "usdc", amount: "100", amounts: { sui: "2", usdc: "100" }, slippageBps: 300, percents: DEFAULT_PERCENTS };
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

/** What `(app)/layout.tsx` hands the provider: the preset cookie, with Home's older one behind it. */
const HOME_12_50_USDC = JSON.stringify({ view: "grid", tab: "trending", pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300 });

test("a reader migrating off Home's cookie keeps their figures through hydration, and ⚡ spends them", async () => {
  // The server migrates, so `initial` is right. If the client read only the preset cookie it would
  // find none, take the defaults for a newer stored preset, and replace 12.5 USDC with 2 SUI --
  // silently, with no write, and the next ⚡ would spend the wrong figure.
  const tab = freshTab();
  const { view } = tab;
  try {
    tab.oldHomeCookie(HOME_12_50_USDC);
    await tab.render(parsePresetPrefs(undefined, HOME_12_50_USDC));
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.slippageBps], ["usdc", "12.5", 300], "the figures survive the mount");
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("when the move cannot be written, the figures still hold for the visit", async () => {
  // The move writes; a browser that drops cookie writes leaves no preset cookie behind. Reading the
  // preset cookie alone would then find none, take the defaults for a newer stored preset, and
  // replace the trader's figures after hydration. The client reads Home's cookie behind it, as the
  // server does, so the visit keeps what the server sent.
  const tab = freshTab((_write, read) => ({ get: read, set: () => {} }));
  const { view, dom } = tab;
  try {
    tab.oldHomeCookie(HOME_12_50_USDC);
    await tab.render(parsePresetPrefs(undefined, HOME_12_50_USDC));
    await act(async () => dom.window.dispatchEvent(new dom.window.Event("focus")));
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.slippageBps], ["usdc", "12.5", 300], "still the trader's figures, not 2 SUI");
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("the move off Home's cookie happens once: the figures go into the preset cookie and leave Home's", async () => {
  const tab = freshTab();
  try {
    tab.oldHomeCookie(HOME_12_50_USDC);
    await tab.render(parsePresetPrefs(undefined, HOME_12_50_USDC));
    assert.deepEqual(tab.stored(), { pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300, percents: DEFAULT_PERCENTS }, "the preset cookie now holds them");
    assert.deepEqual(tab.homeCookie(), { view: "grid", tab: "trending" }, "and Home's cookie keeps its navigation, without the four fields");
  } finally {
    await tab.close();
  }
});

test("after the move, going back to the default figures does not resurrect the old ones", async () => {
  // "No preset cookie" used to mean "read Home's", and the defaults clear the preset cookie, so a
  // trader who set 7 SUI and then went back to standard would have been handed 12.5 USDC again.
  const tab = freshTab();
  const { view } = tab;
  try {
    tab.oldHomeCookie(HOME_12_50_USDC);
    await tab.render(parsePresetPrefs(undefined, HOME_12_50_USDC));
    await act(async () => view.update((now) => ({ ...now, pay: "sui", amount: "7", amounts: { ...now.amounts, sui: "7" } })));
    await act(async () => view.update(() => PRESET_DEFAULT_PREFS));
    assert.deepEqual(tab.stored(), PRESET_DEFAULT_PREFS, "the server would now read the defaults, not 12.5 USDC");
    assert.deepEqual([view.seen.pay, view.seen.amount], ["sui", "2"]);
  } finally {
    await tab.close();
  }
});

test("a press that sets the figures already shown writes nothing, whichever way the preset was built", async () => {
  // The defaults, the parser and `withPresetQuick` order their keys differently, so comparing the
  // stored text would call equal presets different and write on every no-op press.
  const tab = freshTab();
  const { view } = tab;
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    await act(async () => view.update((now) => withPresetQuick(now, { amount: now.amount, pay: now.pay, slippageBps: now.slippageBps })));
    assert.equal(tab.writes.length, 0, "setting the same figures through Home's own path writes nothing");
    assert.equal(tab.dom.window.document.cookie, "");
    await act(async () => view.update((now) => ({ ...now, amount: "7", amounts: { ...now.amounts, sui: "7" } })));
    const writes = tab.writes.length;
    await act(async () => view.update((now) => withPresetQuick(now, { amount: "7", pay: "sui", slippageBps: now.slippageBps })));
    assert.equal(tab.writes.length, writes, "and nor does it once a preset is set");
  } finally {
    await tab.close();
  }
});

test("usePresetPrefs outside the provider throws instead of quietly spending the defaults", async () => {
  const dom = new JSDOM("<div id=\"mount\"></div>", { url: "https://blast.test/", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  function Loose() {
    usePresetPrefs();
    return null;
  }
  const root = createRoot(dom.window.document.getElementById("mount")!);
  const errors: unknown[] = [];
  try {
    await act(async () => root.render(<Loose />));
  } catch (error) {
    errors.push(error);
  }
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /PresetPrefsProvider/);
  dom.window.close();
});
