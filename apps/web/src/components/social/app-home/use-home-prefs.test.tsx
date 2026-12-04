import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { APP_HOME_DEFAULT_PREFS, APP_HOME_PREFS_COOKIE, appHomePrefsCookieLine, parseAppHomePrefs, type AppHomePrefs } from "./app-home-model.ts";
import { useHomePrefs } from "./use-home-prefs.ts";

type Update = ReturnType<typeof useHomePrefs>[1];

test("Home's choices: hydration uses the server's; one press with two changes keeps both; a no-op writes nothing; Back reads the cookie, another tab's writes included; defaults clear it", async () => {
  const dom = new JSDOM("<div id=\"mount\"></div>", { url: "https://blast.test/" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const writes: string[] = [];
  const cookieOf = Object.getOwnPropertyDescriptor(dom.window.Document.prototype, "cookie")!;
  Object.defineProperty(dom.window.document, "cookie", {
    configurable: true,
    get: () => cookieOf.get!.call(dom.window.document),
    set: (line: string) => { writes.push(line); cookieOf.set!.call(dom.window.document, line); },
  });
  const stored = () => parseAppHomePrefs(dom.window.document.cookie.match(new RegExp(`${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=([^;]*)`))?.[1]);

  let seen: AppHomePrefs = APP_HOME_DEFAULT_PREFS;
  let update: Update = () => {};
  function Probe({ initial }: Readonly<{ initial: AppHomePrefs }>) {
    [seen, update] = useHomePrefs(initial);
    return null;
  }
  const mount = dom.window.document.getElementById("mount")!;
  let root = createRoot(mount);
  // Another tab's write, straight to the cookie (not through this tab's hook).
  const otherTab = (prefs: AppHomePrefs) => cookieOf.set!.call(dom.window.document, appHomePrefsCookieLine(prefs, true));
  try {
    otherTab({ ...APP_HOME_DEFAULT_PREFS, tab: "posts" });
    await act(async () => root.render(<Probe initial={APP_HOME_DEFAULT_PREFS} />));
    assert.equal(seen, APP_HOME_DEFAULT_PREFS, "the first mount hydrates the server's HTML, so it starts from the server's reading");

    await act(async () => {
      update((now) => ({ ...now, view: "grid" }));
      update((now) => ({ ...now, lane: "graduated" }));
    });
    assert.equal(seen.view, "grid");
    assert.equal(seen.lane, "graduated", "the second change applied to the first, not to the render's prefs");
    assert.equal(writes.length, 2);
    assert.deepEqual([stored().view, stored().lane], ["grid", "graduated"]);

    await act(async () => update((now) => ({ ...now })));
    assert.equal(writes.length, 2, "a press that changes nothing writes nothing");

    // Another tab changes the quick buy; then Back from a coin remounts Home from a cached payload
    // whose server prefs are older than both.
    otherTab({ ...stored(), amount: "7", amounts: { ...stored().amounts, sui: "7" } });
    await act(async () => root.unmount());
    root = createRoot(mount);
    await act(async () => root.render(<Probe initial={APP_HOME_DEFAULT_PREFS} />));
    assert.deepEqual([seen.view, seen.lane, seen.amount], ["grid", "graduated", "7"], "the remount reads the cookie: this tab's choices and the other tab's");
    await act(async () => update((now) => ({ ...now, tab: "trending" })));
    assert.deepEqual([stored().amount, stored().tab], ["7", "trending"], "the next change keeps the other tab's amount");

    await act(async () => update(() => APP_HOME_DEFAULT_PREFS));
    assert.match(writes.at(-1)!, new RegExp(`^${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=; Max-Age=0; Path=/; SameSite=Lax; Secure$`));
    assert.equal(dom.window.document.cookie, "", "back at the defaults, the visitor carries no Home cookie");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("an open Home never writes back another tab's newer choices, nor its delete; with cookies refused, choices still hold", async () => {
  const dom = new JSDOM("<div id=\"mount\"></div>", { url: "https://blast.test/" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const cookieOf = Object.getOwnPropertyDescriptor(dom.window.Document.prototype, "cookie")!;
  let refused = false;
  Object.defineProperty(dom.window.document, "cookie", {
    configurable: true,
    get: () => cookieOf.get!.call(dom.window.document),
    set: (line: string) => { if (!refused) cookieOf.set!.call(dom.window.document, line); },
  });
  const stored = () => parseAppHomePrefs(dom.window.document.cookie.match(new RegExp(`${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=([^;]*)`))?.[1]);
  const otherTab = (prefs: AppHomePrefs) => cookieOf.set!.call(dom.window.document, appHomePrefsCookieLine(prefs, true));
  let seen: AppHomePrefs = APP_HOME_DEFAULT_PREFS;
  let update: Update = () => {};
  function Probe({ initial }: Readonly<{ initial: AppHomePrefs }>) {
    [seen, update] = useHomePrefs(initial);
    return null;
  }
  const root = createRoot(dom.window.document.getElementById("mount")!);
  try {
    await act(async () => root.render(<Probe initial={APP_HOME_DEFAULT_PREFS} />));
    // Tab A saves; tab B saves a newer quick buy and slippage; A, still open, changes the lane.
    await act(async () => update((now) => ({ ...now, view: "grid" })));
    otherTab({ ...stored(), amount: "7", amounts: { sui: "7", usdc: "5" }, slippageBps: 300 });
    await act(async () => update((now) => ({ ...now, lane: "graduated" })));
    assert.deepEqual([stored().view, stored().lane, stored().amount, stored().slippageBps], ["grid", "graduated", "7", 300], "B's money settings survive A's press");
    assert.deepEqual([seen.amount, seen.slippageBps], ["7", 300], "and A now shows them, so its next ⚡ spends them");

    // Tab B goes back to every default, which deletes the cookie; A changes only the tab.
    otherTab(APP_HOME_DEFAULT_PREFS);
    assert.equal(dom.window.document.cookie, "");
    await act(async () => update((now) => ({ ...now, tab: "trending" })));
    assert.deepEqual(stored(), { ...APP_HOME_DEFAULT_PREFS, tab: "trending" }, "A writes its one change, not its grid and Graduated");

    // Cookies refused: nothing is stored, and each choice still holds for the visit.
    refused = true;
    await act(async () => update((now) => ({ ...now, view: "list" })));
    await act(async () => update((now) => ({ ...now, lane: "new" })));
    assert.deepEqual([seen.tab, seen.view, seen.lane], ["trending", "list", "new"]);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
