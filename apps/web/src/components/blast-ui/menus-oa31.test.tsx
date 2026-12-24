import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, recordAnimations, testEvent, type TestElement } from "../../../test/fixtures/social/test-dom.ts";

/**
 * OA-31: the shell's menus went invisible on their second
 * opening. The close animated with `fill: "forwards"` on a menu that stayed in
 * the page (`hidden`), so the held close outlived the next opening's own
 * animation and took the menu back to opacity 0 (seen in Chromium and
 * WebKit). The gate (version 5) cancels a menu's animations as it opens:
 * "a menu still closing is caught when reopened".
 *
 * OA-28 M2b moved them onto base-ui's `Menu` (`BlastMenu`): a closed
 * menu is unmounted once its exit ends, and one pressed again while it
 * leaves is caught (its exit cancelled, the same menu arriving again). The
 * shell renders in jsdom (`test-dom.ts`) with its animations
 * kept, so a test can run each motion to its end and read the opacity it
 * leaves on the menu.
 */

const { document } = installTestDom();
const motion = recordAnimations();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { AppShell } = await import("./AppShell");

const router = { push: () => undefined, replace: () => undefined, refresh: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
// Node uses Link's Pages entry; provide its context as in NavigationLink.test.tsx.
const linkRouter = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};
const KAI = { accountId: "a-kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };

async function mount(t: TestContext) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const renderShell = (pathname: string) => act(async () =>
    root.render(
      <AppRouterContext value={router as never}>
        <RouterContext value={linkRouter}><PathnameContext value={pathname}>
          <AppShell notificationsHref="/notifications" phoneChrome={null} signedIn viewer={KAI}>
            <p>page</p>
          </AppShell>
        </PathnameContext></RouterContext>
      </AppRouterContext>,
    ),
  );
  await renderShell("/");
  t.after(async () => {
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);
    motion.all.length = 0;
  });
  return async (pathname: string) => {
    await act(async () => root.render(null));
    await renderShell(pathname);
  };
}

const menuOf = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="More"]');
const more = () => document.querySelector<HTMLElement>('button[aria-label="More"]') as TestElement;

/** Time for base-ui's frame and promise turns (animation frames are 16 ms timers here). */
async function frames(): Promise<void> {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
}

/** A mouse press and release: the menus open on the click, as the gate's do. */
async function press(element: TestElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(testEvent("pointerdown", { button: 0, pointerType: "mouse" }));
    element.dispatchEvent(testEvent("mousedown", { button: 0 }));
    element.focus();
    element.dispatchEvent(testEvent("pointerup", { button: 0, pointerType: "mouse" }));
    element.dispatchEvent(testEvent("mouseup", { button: 0 }));
    element.dispatchEvent(testEvent("click", { button: 0, detail: 1 } as never));
  });
  await frames();
}

async function key(name: string): Promise<void> {
  await act(async () => void (document.activeElement as TestElement).dispatchEvent(testEvent("keydown", { key: name })));
  await frames();
}

/** Time passes: every running animation reaches its end, and what waits on them (base-ui's unmount) runs too. */
async function settle(): Promise<void> {
  await act(async () => motion.finishAll());
  await frames();
}

test("choosing a tool dismisses More without waiting for the shell to remount", async t => {
  await mount(t);
  const trigger = more();
  for (const href of ["/vesting", "/airdrop"]) {
    await press(trigger);
    await settle();
    const link = document.querySelector(`[role="menu"] a[href="${href}"]`) as TestElement;
    await press(link);
    assert.equal(trigger.getAttribute("aria-expanded"), "false", href);
    await settle();
    assert.equal(document.querySelector('[role="menu"][aria-label="More"]'), null, href);
  }
});

test("Home More offers Vesting and Airdrop without a duplicate History shortcut", async t => {
  await mount(t);
  await press(more());
  const links = document.querySelectorAll('[role="menu"] a[href^="/"]');
  assert.deepEqual([...links].map(link => link.getAttribute("href")), ["/vesting", "/airdrop"]);
  await key("Escape");
  await settle();
});

test("OA-31: the menu is visible on every opening, not only the first", async (t) => {
  await mount(t);
  for (let opening = 1; opening <= 3; opening += 1) {
    await press(more());
    await settle();
    const menu = menuOf();
    assert.ok(menu, `opening ${opening} shows the menu`);
    assert.equal(motion.heldOpacity(menu), 1, `opening ${opening} leaves it opaque`);
    assert.equal(more().getAttribute("aria-expanded"), "true");
    await press(more());
    assert.equal(menuOf(), menu, "it stays in view while it closes");
    assert.equal(more().getAttribute("aria-expanded"), "false");
    await settle();
    assert.equal(menuOf(), null, `closing ${opening} takes it away`);
  }
});

test("OA-31: a menu still closing is caught: pressed again, it opens and stays open", async (t) => {
  await mount(t);
  const anchor = more();
  await press(anchor);
  await settle();
  const menu = menuOf()!;
  await press(anchor);
  const close = motion.all.at(-1)!;
  assert.equal(close.target, menu);
  assert.equal(close.fill, "forwards");
  assert.equal(close.playState, "running", "the menu is on its way out");
  await press(anchor);
  assert.equal(close.playState, "idle", "the reopening cancels the close, so its end never takes the menu away");
  await settle();
  assert.equal(menuOf(), menu, "the same menu, never unmounted");
  assert.equal(motion.heldOpacity(menu), 1);
  assert.equal(anchor.getAttribute("aria-expanded"), "true");
});

test("background music keeps playing across navigation and tab switches until turned off", async (t) => {
  const audio = document.createElement("audio");
  let paused = true;
  Object.defineProperties(audio, {
    paused: { get: () => paused },
    play: { value: async () => { paused = false; audio.dispatchEvent(testEvent("play")); } },
    pause: { value: () => { paused = true; audio.dispatchEvent(testEvent("pause")); } },
  });
  Object.defineProperty(globalThis, "Audio", { value: function Audio() { return audio; }, configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, "Audio"); });

  const navigate = await mount(t);
  await navigate("/settings");
  const openAudioMenu = async () => {
    await press(document.querySelector<TestElement>('nav[aria-label="Primary"] button[aria-label="Sound"]')!);
    await settle();
  };
  const musicItem = () => document.querySelector<TestElement>('[role="switch"][aria-label="Background music"]')!;
  await openAudioMenu();
  const switches = [...musicItem().closest('[role="dialog"]')!.querySelectorAll('[role="switch"]')];
  assert.deepEqual(switches.map(item => [item.getAttribute("aria-label"), item.getAttribute("aria-checked")]),
    [["Background music", "false"], ["Trades and alerts", "false"], ["Pages and menus", "false"]]);
  assert.equal(audio.getAttribute("src"), null, "opening Sound does not load the track");
  await press(musicItem());
  assert.equal(audio.getAttribute("src"), "/audio/cozy-vinyl-groove.mp3");
  assert.equal(audio.loop, true);
  assert.equal(audio.paused, false, "the listener starts the music");
  assert.equal(window.sessionStorage.getItem("blast.backgroundMusic"), "true", "a reload can recover the on choice");
  await navigate("/presale");
  assert.equal(audio.paused, false, "the route change keeps the same track playing");
  Object.defineProperty(document, "hidden", { value: true, configurable: true });
  try {
    await act(async () => { document.dispatchEvent(testEvent("visibilitychange")); });
    assert.equal(audio.paused, false, "switching browser tabs lets the track keep playing");
  } finally {
    Reflect.deleteProperty(document, "hidden");
  }
  await openAudioMenu();
  assert.equal(musicItem().getAttribute("aria-checked"), "true");
  await press(musicItem());
  assert.equal(audio.paused, true, "the listener can pause from the new page");
  assert.equal(window.sessionStorage.getItem("blast.backgroundMusic"), "false", "a reload also remembers the off choice");
});

test("Escape returns focus to the button that opened the menu", async (t) => {
  await mount(t);
  await press(more());
  await settle();
  await key("Escape");
  await settle();
  assert.equal(menuOf(), null);
  assert.ok(document.activeElement === more(), "focus returns to More");
});
