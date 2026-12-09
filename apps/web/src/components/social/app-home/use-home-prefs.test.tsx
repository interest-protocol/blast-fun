import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { APP_HOME_DEFAULT_PREFS, APP_HOME_PREFS_COOKIE, appHomePrefsCookieLine, parseAppHomePrefs, type AppHomePrefs } from "./app-home-model.ts";
import type { useHomePrefs as UseHomePrefs } from "./use-home-prefs.ts";

type Update = ReturnType<typeof UseHomePrefs>[1];
const COOKIE_VALUE = new RegExp(`${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=([^;]*)`);

/**
 * A Home in a fresh tab: its own copy of the hook (whose "mounted in this tab" flag is per module),
 * a jsdom document whose cookie writes are recorded, and a probe that exposes the hook's prefs.
 */
async function freshTab(name: string, cookie: (write: (line: string) => void, read: () => string) => PropertyDescriptor = (write, read) => ({ get: read, set: write })) {
  const { useHomePrefs } = await import(`./use-home-prefs.ts?${name}`) as { useHomePrefs: typeof UseHomePrefs };
  const dom = new JSDOM("<div id=\"mount\"></div>", { url: "https://blast.test/", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const real = Object.getOwnPropertyDescriptor(dom.window.Document.prototype, "cookie")!;
  const writes: string[] = [];
  const write = (line: string) => { writes.push(line); real.set!.call(dom.window.document, line); };
  const read = () => real.get!.call(dom.window.document) as string;
  Object.defineProperty(dom.window.document, "cookie", { configurable: true, ...cookie(write, read) });
  const view = { seen: APP_HOME_DEFAULT_PREFS as AppHomePrefs, update: (() => {}) as Update };
  function Probe({ initial }: Readonly<{ initial: AppHomePrefs }>) {
    [view.seen, view.update] = useHomePrefs(initial);
    return null;
  }
  const mount = dom.window.document.getElementById("mount")!;
  let root = createRoot(mount);
  return {
    view, writes, dom,
    /** Another tab's write, straight to the cookie. */
    otherTab: (prefs: AppHomePrefs) => real.set!.call(dom.window.document, appHomePrefsCookieLine(prefs, true)),
    stored: () => parseAppHomePrefs(read().match(COOKIE_VALUE)?.[1]),
    render: (initial: AppHomePrefs) => act(async () => root.render(<Probe initial={initial} />)),
    remount: async (initial: AppHomePrefs) => {
      await act(async () => root.unmount());
      root = createRoot(mount);
      await act(async () => root.render(<Probe initial={initial} />));
    },
    close: async () => {
      await act(async () => root.unmount());
      dom.window.close();
    },
  };
}

test("Home's choices: hydration uses the server's; one press with two changes keeps both; a no-op writes nothing; Back reads the cookie; defaults clear it", async () => {
  const tab = await freshTab("hydrate");
  const { view } = tab;
  try {
    tab.otherTab({ ...APP_HOME_DEFAULT_PREFS, tab: "posts" });
    await tab.render(APP_HOME_DEFAULT_PREFS);
    assert.equal(view.seen, APP_HOME_DEFAULT_PREFS, "the first mount hydrates the server's HTML, so it starts from the server's reading");

    await act(async () => {
      view.update((now) => ({ ...now, view: "grid" }));
      view.update((now) => ({ ...now, lane: "graduated" }));
    });
    assert.deepEqual([view.seen.view, view.seen.lane], ["grid", "graduated"], "the second change applied to the first, not to the render's prefs");
    assert.equal(tab.writes.length, 2);
    assert.deepEqual([tab.stored().view, tab.stored().lane, tab.stored().tab], ["grid", "graduated", "launches"], "a navigation press writes this screen's navigation");

    await act(async () => view.update((now) => ({ ...now })));
    assert.equal(tab.writes.length, 2, "a press that changes nothing writes nothing");

    // Back from a coin: Next remounts Home from a cached payload whose server prefs are older; the
    // cookie holds the last write, here another tab's quick buy on top of this tab's choices.
    tab.otherTab({ ...tab.stored(), amount: "7", amounts: { sui: "7", usdc: "5" } });
    await tab.remount(APP_HOME_DEFAULT_PREFS);
    assert.deepEqual([view.seen.view, view.seen.lane, view.seen.amount], ["grid", "graduated", "7"], "the remount reads the cookie, not the cached prefs");

    await act(async () => view.update(() => APP_HOME_DEFAULT_PREFS));
    assert.match(tab.writes.at(-1)!, new RegExp(`^${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=; Max-Age=0; Path=/; SameSite=Lax; Secure$`));
    assert.equal(tab.dom.window.document.cookie, "", "back at the defaults, the visitor carries no Home cookie");
  } finally {
    await tab.close();
  }
});

test("a cookie that cannot be read or written: choices hold for the visit, and Back reopens on the server's prefs", async () => {
  const blocked = () => { throw new Error("SecurityError"); };
  const tab = await freshTab("blocked", () => ({ get: blocked, set: blocked }));
  const { view } = tab;
  const seed: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, view: "grid" };
  try {
    await tab.render(seed);
    await act(async () => view.update((now) => ({ ...now, lane: "graduated" })));
    await act(async () => view.update((now) => ({ ...now, tab: "trending" })));
    assert.deepEqual([view.seen.view, view.seen.lane, view.seen.tab], ["grid", "graduated", "trending"], "each choice holds; nothing throws");
    await tab.remount(seed);
    assert.equal(view.seen, seed, "the unreadable cookie falls back to the screen's prefs, not to the defaults");
  } finally {
    await tab.close();
  }
});

test("the quick buy is one choice: a press stores this screen's coin, amount and slippage together, never another tab's coin with this tab's amount", async () => {
  // `pay`, `amount` and `amounts` are one choice (`amounts[pay]` is `amount`). A write that mixed two
  // tabs' fields would pair a coin with an amount the trader never chose, and the next ⚡ spends it.
  const tab = await freshTab("quick-buy-unit");
  const { view } = tab;
  const usdc100: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, pay: "usdc", amount: "100", amounts: { sui: "1", usdc: "100" }, slippageBps: 100 };
  const coherent = (prefs: AppHomePrefs) => assert.equal(prefs.amounts[prefs.pay], prefs.amount, `${prefs.amount} ${prefs.pay}`);
  try {
    tab.otherTab(usdc100);
    await tab.render(usdc100);
    // Another tab flips to SUI with its own amount and slippage; this tab taps the 50 preset.
    tab.otherTab({ ...usdc100, pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300 });
    await act(async () => view.update((now) => ({ ...now, amount: "50", amounts: { ...now.amounts, usdc: "50" } })));
    const stored = tab.stored();
    assert.deepEqual([stored.pay, stored.amount, stored.slippageBps], ["usdc", "50", 100], "this tab's coin, amount and slippage, never 50 SUI");
    coherent(stored);
    assert.deepEqual([view.seen.pay, view.seen.amount], ["usdc", "50"], "the screen spends what it shows");
    coherent(view.seen);
    // A lane tap has no say over the quick buy: the other tab's newer choice stays stored, whole, and
    // this screen adopts it, so it spends what it shows.
    tab.otherTab({ ...usdc100, pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300 });
    await act(async () => view.update((now) => ({ ...now, lane: "graduated" })));
    assert.deepEqual([tab.stored().pay, tab.stored().amount, tab.stored().slippageBps, tab.stored().lane], ["sui", "7", 300, "graduated"]);
    coherent(tab.stored());
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.slippageBps, view.seen.lane], ["sui", "7", 300, "graduated"]);
    coherent(view.seen);
  } finally {
    await tab.close();
  }
});

test("a tab coming back into view adopts the stored quick buy whole and leaves its tab, lane and view alone", async () => {
  const tab = await freshTab("visible");
  const { view, dom } = tab;
  const mine: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, tab: "trending", lane: "graduated", view: "grid", pay: "usdc", amount: "100", amounts: { sui: "1", usdc: "100" } };
  try {
    tab.otherTab(mine);
    await tab.render(mine);
    tab.otherTab({ ...APP_HOME_DEFAULT_PREFS, tab: "posts", pay: "sui", amount: "7", amounts: { sui: "7", usdc: "100" }, slippageBps: 300 });
    const writes = tab.writes.length;
    await act(async () => dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.slippageBps], ["sui", "7", 300]);
    assert.equal(view.seen.amounts[view.seen.pay], view.seen.amount);
    assert.deepEqual([view.seen.tab, view.seen.lane, view.seen.view], ["trending", "graduated", "grid"], "navigation stays this screen's");
    assert.equal(tab.writes.length, writes, "coming back into view writes nothing");
  } finally {
    await tab.close();
  }
});

test("a cookie the browser drops: the quick buy holds for the visit instead of falling back to the defaults", async () => {
  const tab = await freshTab("dropped", (_write, read) => ({ get: read, set: () => {} }));
  const { view, dom } = tab;
  try {
    await tab.render(APP_HOME_DEFAULT_PREFS);
    await act(async () => view.update((now) => ({ ...now, pay: "usdc", amount: "100", amounts: { ...now.amounts, usdc: "100" } })));
    await act(async () => view.update((now) => ({ ...now, lane: "graduated" })));
    await act(async () => dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    await act(async () => dom.window.dispatchEvent(new dom.window.Event("focus")));
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.lane], ["usdc", "100", "graduated"]);
  } finally {
    await tab.close();
  }
});

test("a window gaining focus adopts another tab's newer quick buy", async () => {
  const tab = await freshTab("focus");
  const { view, dom } = tab;
  try {
    await tab.render(APP_HOME_DEFAULT_PREFS);
    tab.otherTab({ ...APP_HOME_DEFAULT_PREFS, pay: "sui", amount: "7", amounts: { ...APP_HOME_DEFAULT_PREFS.amounts, sui: "7" } });
    await act(async () => dom.window.dispatchEvent(new dom.window.Event("focus")));
    assert.equal(view.seen.amount, "7");
  } finally {
    await tab.close();
  }
});

test("the first mount adopts a stored quick buy that differs from the server's, without writing", async () => {
  const tab = await freshTab("mount-adopt");
  const { view } = tab;
  try {
    tab.otherTab({ ...APP_HOME_DEFAULT_PREFS, pay: "sui", amount: "7", amounts: { ...APP_HOME_DEFAULT_PREFS.amounts, sui: "7" } });
    await tab.render(APP_HOME_DEFAULT_PREFS);
    assert.deepEqual([view.seen.pay, view.seen.amount], ["sui", "7"], "the screen shows the quick buy that ⚡ will spend");
    assert.equal(view.seen.amounts[view.seen.pay], view.seen.amount);
    assert.equal(tab.writes.length, 0, "adopting on mount writes nothing");
  } finally {
    await tab.close();
  }
});

test("another tab writing between this tab's write and its read: the screen takes that quick buy whole", async () => {
  const theirs: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, pay: "usdc", amount: "100", amounts: { ...APP_HOME_DEFAULT_PREFS.amounts, usdc: "100" }, slippageBps: 300 };
  let race = false;
  const tab = await freshTab("write-race", (write, read) => ({
    get: read,
    set: (line: string) => {
      write(line);
      if (race) { race = false; write(appHomePrefsCookieLine(theirs, true)); }
    },
  }));
  const { view } = tab;
  try {
    await tab.render(APP_HOME_DEFAULT_PREFS);
    race = true;
    await act(async () => view.update((now) => ({ ...now, amount: "50", amounts: { ...now.amounts, sui: "50" } })));
    assert.deepEqual([view.seen.pay, view.seen.amount, view.seen.slippageBps], ["usdc", "100", 300], "the stored quick buy, never 50 of the other coin");
    assert.equal(view.seen.amounts[view.seen.pay], view.seen.amount);
  } finally {
    await tab.close();
  }
});

test("an old Following link holds on Back until a press saves the screen, then leaves the URL", async () => {
  const tab = await freshTab("following-link");
  const { view, dom } = tab;
  try {
    const linked = { ...APP_HOME_DEFAULT_PREFS, tab: "trending" as const, following: true };
    dom.reconfigure({ url: "https://blast.test/?tab=following&ref=abc" });
    await tab.render(linked);
    // Back from a coin before any press: the cookie holds Launches, the URL still says Following.
    await tab.remount(APP_HOME_DEFAULT_PREFS);
    assert.deepEqual([view.seen.tab, view.seen.following], ["trending", true], "the link still in the URL opens Trending with the chip on");
    assert.equal(tab.writes.length, 0, "a link alone saves nothing");

    await act(async () => view.update((now) => ({ ...now, view: "grid" })));
    assert.deepEqual([tab.stored().tab, tab.stored().following], ["trending", true], "the press saves the screen as it is");
    assert.equal(dom.window.location.search, "?ref=abc", "and the link leaves the URL, other parameters kept");

    await act(async () => view.update((now) => ({ ...now, tab: "launches" })));
    await tab.remount(APP_HOME_DEFAULT_PREFS);
    assert.equal(view.seen.tab, "launches", "Back now reads the saved choice");
  } finally {
    await tab.close();
  }
});
