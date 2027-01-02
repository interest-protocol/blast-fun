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
  const view = { seen: APP_HOME_DEFAULT_PREFS as AppHomePrefs, update: (() => {}) as Update, restore: (() => {}) as (saved: AppHomePrefs) => void };
  function Probe({ initial }: Readonly<{ initial: AppHomePrefs }>) {
    [view.seen, view.update, view.restore] = useHomePrefs(initial);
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
    // cookie holds the last write, here another tab's tab choice on top of this tab's.
    tab.otherTab({ ...tab.stored(), tab: "trending" });
    await tab.remount(APP_HOME_DEFAULT_PREFS);
    assert.deepEqual([view.seen.view, view.seen.lane, view.seen.tab], ["grid", "graduated", "trending"], "the remount reads the cookie, not the cached prefs");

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

test("Launches' switches hold when Home opens again without them in its URL, and a link alone saves nothing", async () => {
  const tab = await freshTab("launch-switches");
  const { view, dom } = tab;
  try {
    await tab.render(APP_HOME_DEFAULT_PREFS);
    await act(async () => view.update((now) => ({ ...now, held: false, followed: true })));
    // A coin, then the Home button: a new visit to "/", drawn from a payload older than the press.
    await tab.remount(APP_HOME_DEFAULT_PREFS);
    assert.equal(view.seen.followed, true);
    const writes = tab.writes.length;
    dom.reconfigure({ url: "https://blast.test/?positions=1" });
    await tab.remount(APP_HOME_DEFAULT_PREFS);
    assert.deepEqual([view.seen.held, view.seen.followed], [true, undefined], "the link's own board");
    assert.equal(tab.writes.length, writes);
    assert.equal(tab.stored().followed, true, "the saved choice stays");
    await act(async () => view.restore({ ...view.seen, view: "grid" }));
    assert.equal(view.seen.view, "grid");
    assert.equal(tab.writes.length, writes, "nor does Back to a board a link opened replace it");
  } finally {
    await tab.close();
  }
});

test("Back brings the lists' switches, and leaves the phone's and the computer's own rows as they are now", async () => {
  const tab = await freshTab("back-to-lists");
  const { view } = tab;
  try {
    await tab.render(APP_HOME_DEFAULT_PREFS);
    const left = { ...view.seen, held: true, positions: true };
    await act(async () => view.update((now) => ({ ...now, phoneHidden: { new: ["links"] }, columns: ["movers", "new"] })));
    await act(async () => view.restore(left));
    for (const prefs of [view.seen, tab.stored()]) {
      assert.deepEqual([prefs.held, prefs.positions, prefs.phoneHidden, prefs.columns], [true, true, { new: ["links"] }, ["movers", "new"]]);
    }
  } finally {
    await tab.close();
  }
});

test("Display away from Home updates only density, preserving the route and latest tab choices", async () => {
  const tab = await freshTab("external-display");
  const { useBoardDensity } = await import("./use-home-prefs.ts");
  let setFocus!: (next: boolean) => void;
  function Display() {
    setFocus = useBoardDensity().setFocus;
    return null;
  }
  const host = tab.dom.window.document.createElement("div");
  const root = createRoot(host);
  try {
    tab.dom.window.history.replaceState(null, "", "/vesting?tab=following");
    await act(async () => root.render(<Display />));
    tab.otherTab({ ...APP_HOME_DEFAULT_PREFS, tab: "trending", view: "grid", top: false });
    await act(async () => setFocus(true));
    assert.equal(tab.stored().top, false);
    assert.deepEqual([tab.stored().focus, tab.stored().tab, tab.stored().view], [true, "trending", "grid"]);
    assert.equal(tab.dom.window.location.pathname + tab.dom.window.location.search, "/vesting?tab=following");
  } finally {
    await act(async () => root.unmount());
    await tab.close();
  }
});
