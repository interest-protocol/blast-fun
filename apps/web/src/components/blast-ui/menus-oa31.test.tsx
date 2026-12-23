import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, recordAnimations, testEvent, type TestElement } from "../../../test/fixtures/social/test-dom.ts";

/**
 * OA-31: the account and Create menus went invisible on their second
 * opening. The close animated with `fill: "forwards"` on a menu that stayed in
 * the page (`hidden`), so the held close outlived the next opening's own
 * animation and took the menu back to opacity 0 (seen in Chromium and
 * WebKit). The gate (version 5) cancels a menu's animations as it opens:
 * "a menu still closing is caught when reopened".
 *
 * OA-28 M2b moved both menus onto base-ui's `Menu` (`BlastMenu`): a closed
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
const { ACCOUNT_MENU_ID } = await import("./AccountMenu");
const { useShellAction } = await import("./shell-actions");

const pushed: string[] = [];
const router = { push: (href: string) => void pushed.push(href), replace: () => undefined, refresh: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
// Node uses Link's Pages entry; provide its context as in NavigationLink.test.tsx.
const linkRouter = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};
const KAI = { accountId: "a-kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };

function ActionHost({ onDeposit, onNotifications }: Readonly<{ onDeposit: () => void; onNotifications: () => void }>) {
  useShellAction("openDeposit", onDeposit);
  useShellAction("openNotifications", onNotifications);
  return null;
}

async function mount(t: TestContext, { signedIn = true, viewerLoading = false, onSignOut, onAccountMenuOpen, onDeposit = () => undefined, onNotifications = () => undefined }: Readonly<{ signedIn?: boolean; viewerLoading?: boolean; onSignOut?: () => Promise<void>; onAccountMenuOpen?: () => void; onDeposit?: () => void; onNotifications?: () => void }> = {}) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const renderShell = (pathname: string) => act(async () =>
    root.render(
      <AppRouterContext value={router as never}>
        <RouterContext value={linkRouter}><PathnameContext value={pathname}>
          <AppShell portfolio={{ status: "ready", summary: { total_usd: 4760.34, today: { usd: 120.5, pct: 2.6 }, wallet: { sui: { units: 812.5, usd: 3660.34 }, usdc: { units: 1100, usd: 1100 } } } }} overlays={<ActionHost onDeposit={onDeposit} onNotifications={onNotifications} />} onSignOut={onSignOut} onAccountMenuOpen={onAccountMenuOpen} signInHref="/sign-in" signedIn={signedIn} viewer={signedIn && !viewerLoading ? KAI : null} viewerLoading={viewerLoading}>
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
    pushed.length = 0;
  });
  return async (pathname: string) => {
    await act(async () => root.render(null));
    await renderShell(pathname);
  };
}

const menuOf = (id: string) => document.getElementById(id);
/** The persistent header account action. */
const TRIGGERS = { [ACCOUNT_MENU_ID]: "button.topbarAvatar" } as const;
const button = (id: keyof typeof TRIGGERS) => document.querySelector<HTMLElement>(TRIGGERS[id]) as TestElement;
const rows = (id: string) => [...menuOf(id)!.querySelectorAll<HTMLElement>('[role="menuitem"]')];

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
  const trigger = document.querySelector('button[aria-label="More"]') as TestElement;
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
  await press(document.querySelector('button[aria-label="More"]') as TestElement);
  const links = document.querySelectorAll('[role="menu"] a[href^="/"]');
  assert.deepEqual([...links].map(link => link.getAttribute("href")), ["/vesting", "/airdrop"]);
  await key("Escape");
  await settle();
});

for (const [name, id] of [
  ["account", ACCOUNT_MENU_ID],
] as const) {
  test(`OA-31: the ${name} menu is visible on every opening, not only the first`, async (t) => {
    await mount(t);
    for (let opening = 1; opening <= 3; opening += 1) {
      await press(button(id));
      await settle();
      const menu = menuOf(id);
      assert.ok(menu, `opening ${opening} shows the menu`);
      assert.equal(motion.heldOpacity(menu), 1, `opening ${opening} leaves it opaque`);
      assert.equal(button(id).getAttribute("aria-expanded"), "true");
      await press(button(id));
      assert.equal(menuOf(id), menu, "it stays in view while it closes");
      assert.equal(button(id).getAttribute("aria-expanded"), "false");
      await settle();
      assert.equal(menuOf(id), null, `closing ${opening} takes it away`);
    }
  });

  test(`OA-31: the ${name} menu still closing is caught: pressed again, it opens and stays open`, async (t) => {
    await mount(t);
    const anchor = button(id);
    await press(anchor);
    await settle();
    const menu = menuOf(id)!;
    await press(anchor);
    const close = motion.all.at(-1)!;
    assert.equal(close.target, menu);
    assert.equal(close.fill, "forwards");
    assert.equal(close.playState, "running", "the menu is on its way out");
    await press(anchor);
    assert.equal(close.playState, "idle", "the reopening cancels the close, so its end never takes the menu away");
    await settle();
    assert.equal(menuOf(id), menu, "the same menu, never unmounted");
    assert.equal(motion.heldOpacity(menu), 1);
    assert.equal(anchor.getAttribute("aria-expanded"), "true");
  });
}

test("the account menu shows Profile, Appearance, Send feedback and Log out; Appearance keeps it open", async (t) => {
  let signedOut = 0;
  await mount(t, { onSignOut: async () => void (signedOut += 1) });
  await press(button(ACCOUNT_MENU_ID));
  await settle();
  const menu = menuOf(ACCOUNT_MENU_ID)!;
  assert.equal(menu.getAttribute("role"), "menu");
  assert.equal(menu.getAttribute("aria-label"), "Account");
  assert.equal(button(ACCOUNT_MENU_ID).getAttribute("aria-controls"), ACCOUNT_MENU_ID);
  assert.equal(button(ACCOUNT_MENU_ID).getAttribute("aria-label"), "Account menu");
  const items = rows(ACCOUNT_MENU_ID);
  assert.equal(items.length, 4);
  // Send feedback is a plain menu row: the native-button ledger only shrinks.
  const pressable = items.filter((item) => item.textContent !== "Send feedback");
  assert.ok(pressable.every((item) => item.localName === "button" && item.getAttribute("type") === "button"), "rows are buttons (the gate's button.mitem presses)");
  assert.equal(items.find((item) => item.textContent === "Send feedback")?.getAttribute("role"), "menuitem");
  // Words only: no separators, and Log out does not repeat the handle.
  const order = [...menu.children].map((child) => (child.getAttribute("role") === "separator" ? "—" : child.textContent));
  assert.deepEqual(order.map((text) => text.replace(/(System|Light|Dark)$/, "")), [
    "Kai Moreno@kaimoreno",
    "Appearance",
    "Send feedback",
    "Log out",
  ]);
  // The viewer's row: a 40px avatar first and a chevron last (the gate's `.mitem.acct-me`).
  assert.match(items[0]!.className, /\bacctMe\b/);
  assert.equal([...items[0]!.children].at(-1)!.localName, "svg");
  assert.equal([...items[0]!.children].at(-1)!.querySelector("path")!.getAttribute("d"), "m9 6 6 6-6 6");
  assert.equal(menu.querySelector(".wico"), null, "no item icons");
  assert.equal(document.activeElement, items[0], "the first item takes focus");
  assert.match(items[1]!.textContent, /^Appearance(System|Light|Dark)$/);
  const before = items[1]!.textContent;
  await press(items[1]!);
  assert.ok(menuOf(ACCOUNT_MENU_ID), "Appearance keeps the menu open, as the gate's theme-cycle does");
  assert.notEqual(rows(ACCOUNT_MENU_ID)[1]!.textContent, before, "and shows the next theme");
  assert.equal(items[3]!.textContent, "Log out");
  await press(rows(ACCOUNT_MENU_ID)[3]!);
  assert.equal(signedOut, 1);
  assert.equal(button(ACCOUNT_MENU_ID).getAttribute("aria-expanded"), "false", "a choice closes the menu");
});

test("UI-01 (§1.4): the viewer's row goes to their profile and closes the menu", async (t) => {
  await mount(t);
  await press(button(ACCOUNT_MENU_ID));
  await settle();
  await press(rows(ACCOUNT_MENU_ID)[0]!);
  assert.deepEqual(pushed, ["/@kaimoreno"]);
  await settle();
  assert.equal(menuOf(ACCOUNT_MENU_ID), null);
});

test("opening the account menu warms the account's settings, and the menu itself offers neither Settings nor Invites", async (t) => {
  const warm = t.mock.fn();
  await mount(t, { onAccountMenuOpen: warm });
  assert.equal(warm.mock.calls.length, 0);
  await press(button(ACCOUNT_MENU_ID));
  await settle();
  assert.equal(warm.mock.calls.length, 1);
  assert.deepEqual(pushed, []);
  // Settings, Invites and Claims are doors on the profile itself (the 2026-12-11 board), so the
  // menu is not a second way in: its own rows reach the profile and nothing behind it.
  const labels = rows(ACCOUNT_MENU_ID).map((item) => item.textContent);
  assert.equal(labels.filter((text) => /Settings|Invites|Claims/.test(text)).length, 0, labels.join(" · "));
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
    await press(button(ACCOUNT_MENU_ID));
    await settle();
    await press(rows(ACCOUNT_MENU_ID).find(item => item.textContent === "Sound")!);
    await settle();
  };
  const musicItem = () => document.querySelector<TestElement>('[role="switch"][aria-label="Background music"]')!;
  await openAudioMenu();
  const switches = [...musicItem().closest('[role="dialog"]')!.querySelectorAll('[role="switch"]')];
  assert.deepEqual(switches.map(item => [item.getAttribute("aria-label"), item.getAttribute("aria-checked")]),
    [["Background music", "false"], ["Trades and alerts", "false"], ["Taps and pages", "false"]]);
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

test("Escape returns account focus to the top bar's avatar", async (t) => {
  await mount(t);
  const avatar = document.querySelector("button.topbarAvatar") as TestElement;
  await press(avatar);
  await settle();
  await key("Escape");
  await settle();
  assert.equal(menuOf(ACCOUNT_MENU_ID), null);
  assert.ok(document.activeElement === avatar, "focus returns to the avatar");
});

test("the wallet shows the total, today's move, SUI and USDC, masks them together, and restores keyboard focus", async (t) => {
  const { setShellPref } = await import("./use-shell-prefs");
  await mount(t);
  const trigger = document.querySelector("button.accountBalance") as TestElement;
  await press(trigger);
  const popup = document.querySelector(".balancePopup")!;
  assert.match(popup.textContent, /^Wallet/);
  const amounts = ["$4,760.34", "+$120.50", "812.5", "$3,660.34", "1,100", "$1,100.00"];
  for (const amount of amounts) assert.ok(popup.textContent.includes(amount), amount);
  await act(async () => setShellPref("amountsHidden", true));
  for (const amount of amounts) assert.ok(!popup.textContent.includes(amount), amount);
  assert.match(trigger.getAttribute("aria-label")!, /hidden/);
  await key("Escape");
  await settle();
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement, trigger);
  await act(async () => setShellPref("amountsHidden", false));
});

test("the wallet's Deposit runs Deposit and closes; Bridge shows only when the bridge is on", async (t) => {
  let opened = 0;
  await mount(t, { onDeposit: () => { opened += 1; } });
  const trigger = document.querySelector("button.accountBalance") as TestElement;
  await press(trigger);
  const moves = [...document.querySelectorAll<HTMLElement>(".walletMove")];
  assert.deepEqual(moves.map((move) => move.textContent), ["Deposit", "Withdraw"]);
  await press(moves[0] as TestElement);
  assert.equal(opened, 1);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

test("the account-bar bell dispatches the existing notifications action", async (t) => {
  let opened = 0;
  await mount(t, { onNotifications: () => { opened += 1; } });
  const bell = document.querySelector("header button.nb") as TestElement;
  await press(bell);
  assert.equal(opened, 1);
  assert.equal(document.activeElement, bell);
  assert.equal(document.querySelector("nav[aria-label=Primary] [title=Notifications]"), null);
});
