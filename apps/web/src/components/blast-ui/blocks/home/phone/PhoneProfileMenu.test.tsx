import assert from "node:assert/strict";
import test from "node:test";

import type { ReactNode } from "react";

import type { ServiceHealthView } from "../../../ServiceStatus.tsx";
import type { ShellViewer } from "../../../shell-viewer.ts";
import { JSDOM } from "jsdom";

// The menu portals into the Blast UI root (`usePortalContainer`), as in the app.
const dom = new JSDOM("<!doctype html><html><body><div data-blast-ui></div></body></html>", { url: "https://blast.test", pretendToBeVisual: true });
const { window } = dom;
Object.assign(globalThis, {
  window, self: window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  Node: window.Node, getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PhoneProfileMenu } = await import("./PhoneProfileMenu.tsx");
const { waitFor } = await import("../../../../../../test/fixtures/social/test-dom.ts");
const { WalletDisclosure } = await import("../desktop/DesktopHeader.tsx");
const { HomeAppearanceMenu } = await import("../../../controls.ts");
const { ShellActionsProvider } = await import("../../../shell-actions.tsx");

async function open(props: Readonly<{ viewer?: ShellViewer; profileHref?: string; unread?: boolean; notificationsHref?: string; onSignIn?: () => void; wallets?: ReactNode; service?: ServiceHealthView; open?: boolean }>) {
  const mount = window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div"));
  const root = createRoot(mount);
  await act(async () => root.render(<PhoneProfileMenu notificationsHref="/notifications" onQuickBuySettings={() => undefined} open profileHref="/@kai" {...props} />));
  const menu = window.document.querySelector('[role="menu"][aria-label="Profile menu"]')!;
  return { menu, root };
}

/** A tap in a place of its own, unless `at` says where. */
async function press(target: Element | null | undefined, at = { x: (taps += 100), y: 800 }, detail = 1): Promise<void> {
  await act(async () => { target!.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail, clientX: at.x, clientY: at.y })); });
}
let taps = 0;

const menu = () => window.document.querySelector('[role="menu"][aria-label="Profile menu"]:not([inert])');
const sheet = () => window.document.querySelector('[role="dialog"]:not([aria-hidden="true"])');

function items(menu: Element): Element[] {
  return [...menu.querySelectorAll('[role="menuitem"]')];
}

function rows(menu: Element): string[] {
  return items(menu).map((row) => row.querySelector(".t")?.textContent ?? "");
}

test("the menu carries Signals, the row the phone header's bell left to it", async () => {
  const { menu, root } = await open({ unread: true });
  assert.deepEqual(rows(menu), ["Profile", "Signals", "Buy preset", "Leaderboard", "Vesting", "Airdrop", "Settings", "Sound"]);
  assert.equal(menu.querySelector('a[href="/history"]'), null);
  assert.equal(items(menu)[6]?.getAttribute("href"), "/@kai#settings");
  const alerts = items(menu)[1]!;
  assert.equal(alerts.localName, "a", "it links to the notifications page");
  assert.equal(alerts.getAttribute("href"), "/notifications");
  assert.equal(alerts.getAttribute("aria-label"), "Signals, unread");
  assert.ok(alerts.querySelector(".tdot"), "unread shows the board's dot on the row");
  // With the menu shut the ball keeps the unread dot and says so.
  const ball = window.document.querySelector("[data-header-profile]")!;
  assert.equal(ball.getAttribute("aria-label"), "Your profile, unread notifications");
  assert.ok(ball.querySelector("[class*='alert']"), "the ball carries the dot");
  await act(async () => root.unmount());
});

test("every row's glyph is drawn at the row size, so none can fill the menu", async () => {
  // A kit icon with no width/height is sized by its icon-button rules; in a menu row it
  // grew to fill the popup and pushed the label off the screen (seen on dev, 2026-12-11).
  const { menu, root } = await open({ unread: true });
  const glyphs = items(menu).map((row) => row.querySelector("svg")!);
  assert.equal(glyphs.length, 8);
  for (const glyph of glyphs) {
    assert.equal(glyph.getAttribute("width"), "20", `${glyph.parentElement?.textContent} has an unsized glyph`);
    assert.equal(glyph.getAttribute("height"), "20");
  }
  await act(async () => root.unmount());
});

test("nothing unread leaves the row and the ball plain; no page means no row", async () => {
  const read = await open({});
  const alerts = items(read.menu)[1]!;
  assert.equal(alerts.getAttribute("aria-label"), "Signals");
  assert.equal(alerts.querySelector(".tdot"), null);
  const ball = window.document.querySelector("[data-header-profile]")!;
  assert.equal(ball.getAttribute("aria-label"), "Your profile");
  assert.equal(ball.querySelector("[class*='alert']"), null);
  await act(async () => read.root.unmount());

  const bare = await open({ notificationsHref: undefined });
  assert.deepEqual(rows(bare.menu), ["Profile", "Buy preset", "Leaderboard", "Vesting", "Airdrop", "Settings", "Sound"]);
  await act(async () => bare.root.unmount());
});

test("guests can reach Sound without signing in or seeing private links", async () => {
  const { menu, root } = await open({ onSignIn: () => undefined });
  assert.deepEqual(rows(menu), ["Sign in", "Leaderboard", "Vesting", "Airdrop", "Sound"]);
  assert.equal(menu.querySelector("a")?.getAttribute("href"), "/leaderboard");
  await act(async () => root.unmount());
});

test("Settings stays reachable before a profile URL exists", async () => {
  const { menu, root } = await open({ profileHref: undefined });
  assert.deepEqual(rows(menu), ["Signals", "Buy preset", "Leaderboard", "Vesting", "Airdrop", "Settings", "Sound"]);
  assert.equal(items(menu)[5]?.getAttribute("href"), "/settings");
  await act(async () => root.unmount());
});

test("switching to Settings from Claims keeps one Back step to the overview", async () => {
  const { showProfileSection } = await import("../../../nav.ts");
  window.history.replaceState(null, "", "/@kai");
  showProfileSection("#claims", "profile-link-claims");
  const entries = window.history.length;
  showProfileSection("#settings");
  assert.equal(window.history.length, entries);
  assert.equal(window.history.state.profileReturn, "profile-link-claims");
  assert.equal(window.location.hash, "#settings");
  const back = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
  showProfileSection("");
  await back;
  assert.equal(window.location.href, "https://blast.test/@kai");
});

test("the bottom menu describes the signed-in viewer once and hides it on sign-out", async () => {
  const viewer = { accountId: "kai", callsign: "kai", displayName: "Kai Moreno", avatarUrl: null, verified: true };
  for (const displayName of ["   ", "kai", "@kai", "Kai Moreno"]) {
    const { menu, root } = await open({ viewer: { ...viewer, displayName } });
    const id = menu.getAttribute("aria-describedby");
    assert.ok(id);
    const identity = window.document.getElementById(id);
    assert.ok(identity && menu.contains(identity));
    assert.equal(identity.querySelector("strong")?.textContent, displayName === viewer.displayName ? displayName : "@kai");
    assert.equal(identity.textContent?.split("@kai").length, 2);
    await act(async () => root.unmount());
  }
  const guest = await open({ viewer, onSignIn: () => undefined });
  assert.equal(guest.menu.getAttribute("aria-describedby"), null);
  assert.doesNotMatch(guest.menu.textContent ?? "", /@kai/);
  await act(async () => guest.root.unmount());
});

test("the identity row is the way to the profile, so no Profile row repeats it", async () => {
  const viewer = { accountId: "kai", callsign: "kai", displayName: "Kai Moreno", avatarUrl: null, verified: false };
  const { menu, root } = await open({ viewer });
  const identity = menu.querySelector('[role="menuitem"][aria-label^="Your profile"]')!;
  assert.equal(identity.getAttribute("href"), "/@kai");
  assert.equal(identity.getAttribute("aria-label"), "Your profile, Kai Moreno, @kai");
  assert.deepEqual(rows(menu).slice(1, 6), ["Signals", "Buy preset", "Leaderboard", "Vesting", "Airdrop"]);
  await act(async () => root.unmount());
});

test("the wallet row names the wallet and what a press does", async () => {
  for (const [count, words] of [[1, "Your wallet"], [2, "Switch wallet"]] as const) {
    const { menu, root } = await open({ wallets: <WalletDisclosure collapsed count={count} label="0x7a3f…e147" mark={null}>Slush</WalletDisclosure> });
    assert.equal(menu.querySelector("[aria-expanded]")?.textContent, words + "0x7a3f…e147");
    await act(async () => root.unmount());
  }
});

test("Back in a setting's sheet opens the menu again; Close leaves it shut", async () => {
  const { online } = await import("../../../example-service-health.ts");
  const { root } = await open({ service: online, open: undefined });
  const status = () => items(menu()!).find(row => row.getAttribute("aria-label")?.startsWith("Service status"));
  await press(window.document.querySelector("[data-header-profile]"));
  await waitFor(menu, "the menu opens");
  await press(status());
  await press(await waitFor(() => sheet()?.querySelector('[aria-label="Back"]'), "the sheet has a way back"));
  await waitFor(() => menu() && !sheet(), "Back returns to the menu");
  await press(status());
  await press(await waitFor(() => sheet()?.querySelector('[aria-label="Close"]'), "the sheet can close"));
  await waitFor(() => !sheet(), "Close shuts the sheet");
  assert.equal(menu(), null);
  await act(async () => root.unmount());
});

test("a setting's sheet leaves with its account and stays shut for the next one", async () => {
  const { online } = await import("../../../example-service-health.ts");
  const root = createRoot(window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div")));
  const draw = (pending: boolean) => act(async () => root.render(<PhoneProfileMenu pending={pending} service={online} />));
  await draw(false);
  await press(window.document.querySelector("[data-header-profile]"));
  await press(await waitFor(() => window.document.querySelector('[role="menuitem"][aria-label^="Service status"]'), "the menu opens"));
  await waitFor(sheet, "Status opens its sheet");
  await draw(true);
  await draw(false);
  assert.equal(sheet(), null);
  assert.equal(menu(), null);
  await act(async () => root.unmount());
});

test("Guide keeps its full spoken name, and Theme's Back opens the menu on screen after a turn of the phone", async () => {
  let back: (() => void) | undefined;
  const root = createRoot(window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div")));
  const draw = (turn: number) => act(async () => root.render(<ShellActionsProvider>
    <HomeAppearanceMenu value={(_, onBack) => { back = onBack; }}><PhoneProfileMenu key={turn} /></HomeAppearanceMenu>
  </ShellActionsProvider>));
  await draw(1);
  await press(window.document.querySelector("[data-header-profile]"));
  await waitFor(menu, "the menu opens");
  assert.equal(items(menu()!).find(item => item.textContent === "Guide")?.getAttribute("aria-label"), "Home guide");
  await press(items(menu()!).find(item => item.textContent === "Theme"));
  await draw(2);
  assert.equal(menu(), null);
  await act(async () => back!());
  await waitFor(menu, "Back opens the menu mounted now");
  await act(async () => root.unmount());
});

test("the menu is a sheet: a scrim behind it, and a row that unfolds holds the sheet's height until it folds", async () => {
  const { menu, root } = await open({ wallets: <WalletDisclosure collapsed count={3} label="@kai" mark={null}>Slush</WalletDisclosure> });
  assert.ok(menu.classList.contains("k-sheet"));
  assert.ok(menu.querySelector(":scope > .k-grab"), "the pull handle");
  assert.ok(window.document.querySelector(".k-scrim"));
  Object.defineProperty(menu, "offsetHeight", { value: 508 });
  const held = () => (menu as HTMLElement).style.getPropertyValue("--sheet-hold");
  const wallets = [...menu.querySelectorAll<HTMLElement>("[aria-expanded]")].find(row => row.textContent?.startsWith("Switch wallet"))!;
  await act(async () => wallets.click());
  assert.equal(held(), "508px");
  await act(async () => wallets.click());
  assert.equal(held(), "", "folded: a turned phone gets the whole height");
  await act(async () => root.unmount());
});

test("the second tap of a double tap on Profile chooses nothing in the sheet that rises under it", async (t) => {
  const { online } = await import("../../../example-service-health.ts");
  const { root } = await open({ service: online, open: undefined });
  const ball = () => window.document.querySelector("[data-header-profile]");
  const status = () => items(menu()!).find(row => row.getAttribute("aria-label")?.startsWith("Service status"));
  const spot = { x: 350, y: 800 };
  let now = Date.now();
  t.mock.method(Date, "now", () => now);

  await press(ball(), spot);
  await waitFor(menu, "the menu opens");
  now += 120;
  await press(status(), { x: 354, y: 797 });
  assert.ok(menu(), "the menu stays open");
  assert.equal(sheet(), null, "and nothing else opens");
  now += 120;
  await press(status(), { x: 200, y: 797 });
  await waitFor(sheet, "a quick tap on another place counts");

  await press(sheet()!.querySelector('[aria-label="Back"]'), spot);
  await waitFor(() => menu() && !sheet(), "Back returns to the menu");
  now += 120;
  await press(status(), spot);
  assert.equal(sheet(), null, "the same after Back");
  await press(status(), spot, 0);
  await waitFor(sheet, "a key or a screen reader counts at once");

  await press(sheet()!.querySelector('[aria-label="Back"]'), spot);
  await waitFor(() => menu() && !sheet(), "Back again");
  now += 600;
  await press(status(), spot);
  await waitFor(sheet, "a later tap in the same place counts");
  await act(async () => root.unmount());
});
