import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { APP_HOME_DEFAULT_PREFS, APP_HOME_PREFS_COOKIE, parseAppHomePrefs, type AppHomePrefs } from "./app-home-model.ts";
import { useHomePrefs } from "./use-home-prefs.ts";

type Update = ReturnType<typeof useHomePrefs>[1];

test("Home's choices: one press with two changes keeps both, a no-op writes nothing, defaults clear the cookie, Back reopens on the newest", async () => {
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
  try {
    await act(async () => root.render(<Probe initial={APP_HOME_DEFAULT_PREFS} />));
    assert.equal(seen, APP_HOME_DEFAULT_PREFS, "a hard load starts from the server's reading");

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

    // Back from a coin: Next remounts Home from a cached payload whose server prefs are older.
    await act(async () => root.unmount());
    root = createRoot(mount);
    await act(async () => root.render(<Probe initial={APP_HOME_DEFAULT_PREFS} />));
    assert.deepEqual([seen.view, seen.lane], ["grid", "graduated"], "the remount shows the last written choices, not the cached ones");

    await act(async () => update(() => APP_HOME_DEFAULT_PREFS));
    assert.match(writes.at(-1)!, new RegExp(`^${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=; Max-Age=0; Path=/; SameSite=Lax; Secure$`));
    assert.equal(dom.window.document.cookie, "", "back at the defaults, the visitor carries no Home cookie");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
