import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { FeelProvider } from "#web/components/blast-feel/FeelProvider.tsx";
import { HomeDock } from "#web/components/social/HomeDock.tsx";
import { SocialNotFound } from "#web/components/social/SocialPlaceholders.tsx";
import { AppShell } from "./AppShell";
import { DesktopHeader } from "./blocks/home/desktop/DesktopHeader";
import { PhoneHeader } from "./blocks/home/phone/PhoneHeader";
import { HeaderExtrasProvider } from "./header-extras";
import { PRESET_DEFAULT_PREFS } from "./preset-prefs.ts";
import type { ShellViewer } from "./shell-viewer";
import { shellViewerOf } from "./shell-viewer";
import { PresetPrefsProvider } from "./use-preset-prefs.tsx";

const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
const at = (pathname: string, node: ReactNode) =>
  renderToStaticMarkup(
    <AppRouterContext value={router}>
      <PathnameContext value={pathname}>{node}</PathnameContext>
    </AppRouterContext>,
  );

const KAI: ShellViewer = { accountId: "a-kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };

function shell(props: Partial<Parameters<typeof AppShell>[0]> = {}, pathname = "/feed"): string {
  return at(
    pathname,
    <FeelProvider>
      <AppShell notificationsHref="/notifications" phoneChrome={null} signedIn viewer={KAI} {...props}>
        {props.children ?? <p>page</p>}
      </AppShell>
    </FeelProvider>,
  );
}

/** From #1626 to 2026-12-25 it had lost its place: it stood at the top left while Home's coins were on their way, and showed on the phone. */
test("the bar that stands in while Home loads has the bottom bar's own place", () => {
  const barOf = (html: string) => new JSDOM(html).window.document.querySelector("[data-shell-dock], [data-dock-pending]")!.className;
  assert.equal(barOf(shell({ homeHeader: true }, "/")), barOf(at("/", <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><HomeDock guest={false} loading /></PresetPrefsProvider>)));
});

test("More reads as current on a tool's page and only there", () => {
  const trigger = (pathname: string) => new JSDOM(shell({}, pathname)).window.document.querySelector('nav[aria-label="Primary"] [aria-label="More"]')!;
  assert.equal(trigger("/feed").getAttribute("aria-haspopup"), "menu");
  for (const path of ["/vesting", "/vesting/new", "/airdrop"]) assert.equal(trigger(path).getAttribute("data-current"), "true", path);
  assert.equal(trigger("/history").getAttribute("data-current"), null);
  assert.equal(trigger("/feed").getAttribute("data-current"), null);
  assert.equal(trigger("/leaderboard").getAttribute("data-current"), null);
});

test("Home and the app share a fixed five-place rail and palette", () => {
  const html = shell();
  const document = new JSDOM(html).window.document;
  for (const route of ["/", "/leaderboard", "/vesting", "/airdrop", "/@kaimoreno", "/coin/sample", "/launch"]) {
    const page = new JSDOM(shell({ homeHeader: route === "/" }, route)).window.document;
    const nav = page.querySelector('[data-shell-rail]')!;
    assert.deepEqual([...nav.querySelectorAll(":scope > :first-child > :is(a,button)")].map(node => node.getAttribute("aria-label")), ["Home", "Swap", "Leaderboard", "More", "Search"], route);
    assert.ok(nav.querySelector('button[aria-label="Sound"][aria-haspopup="dialog"]'), route);
    assert.equal(nav.querySelector('[href="/history"], [href="/launch"]'), null);
    assert.equal(nav.getAttribute("data-open"), null);
  }
  const rail = document.querySelector('[data-shell-rail]')!;
  assert.equal(rail.querySelector('a[aria-label="Home"]')?.getAttribute("aria-current"), "page");
  assert.equal(rail.querySelector('button[aria-label="Swap"]')?.getAttribute("aria-haspopup"), "dialog");
  assert.equal(rail.querySelector('button[aria-label="Search"]')?.getAttribute("aria-keyshortcuts"), "/");
  assert.equal(document.querySelector("audio"), null, "the player is created only after opt-in");
  assert.doesNotMatch(html, /cozy-vinyl-groove\.mp3/, "never requests the track on page load");
});

/** On 2026-12-23 Search named its key on hover and Swap did not, though S opens it on every page. */
test("the rail's Swap names the trader's own key on a page that hears no other letter", () => {
  const places = (swapKey: string) => {
    const html = at("/leaderboard", <HeaderExtrasProvider settings={{ swapKey }}><FeelProvider>
      <AppShell notificationsHref="/notifications" phoneChrome={null} signedIn viewer={KAI}>page</AppShell>
    </FeelProvider></HeaderExtrasProvider>);
    return [...new JSDOM(html).window.document.querySelectorAll("[data-shell-rail] > :first-child > :is(a, button)")];
  };
  const names = (swapKey: string) => places(swapKey).map((item) => item.getAttribute("title"));
  assert.deepEqual(names("J"), ["Home", "Swap (J)", "Leaderboard", "More", "Search (/)"]);
  assert.equal(places("J")[1]!.getAttribute("aria-keyshortcuts"), "J");
  // Swap took Search's key, so Search names none.
  assert.deepEqual(names("/"), ["Home", "Swap (/)", "Leaderboard", "More", "Search"]);
});

test("the shell draws one header per width, the ones it is given", () => {
  const { document } = new JSDOM(shell({ desktopHeader: <header data-desk="" />, phoneChrome: <header data-phone="" /> }, "/settings")).window;
  assert.equal(document.querySelectorAll("header").length, 2);
  assert.ok(document.querySelector("[data-shell-desk-header] > [data-desk]"));
  assert.ok(document.querySelector(".phoneChrome > [data-phone]"));
});

test("the site's shell has no Blast Mode control", () => {
  const { document } = new JSDOM(shell()).window;
  assert.equal(document.querySelector('[aria-label="Blast mode" i]'), null);
  assert.equal(document.querySelector('[aria-keyshortcuts="B F"]'), null);
});

test("the desktop header's one bell opens the notifications page and says what is unread", () => {
  const header = <DesktopHeader account={null} accountState="loading" buy={null} money={null} />;
  const bell = (props: Partial<Parameters<typeof AppShell>[0]>, pathname?: string) => {
    const bells = new JSDOM(shell({ desktopHeader: header, ...props }, pathname)).window.document.querySelectorAll('[title="Signals"]');
    assert.equal(bells.length, 1);
    return bells[0]!;
  };
  const unread = bell({ unreadCount: 3 });
  assert.equal(unread.getAttribute("href"), "/notifications");
  assert.equal(unread.getAttribute("aria-label"), "Signals, 3 unread");
  assert.equal(unread.querySelector('em[aria-hidden="true"]')?.textContent, "3");
  assert.equal(bell({ unreadCount: 100 }).querySelector("em")?.textContent, "99+");
  const none = bell({ unreadCount: 0 });
  assert.equal(none.getAttribute("aria-label"), "Signals");
  assert.equal(none.querySelector("em"), null);
  assert.equal(bell({}, "/notifications").getAttribute("aria-current"), "page");
});

test("desktop guests see Sign in without a preset, even while signing in or receiving stale Home controls", () => {
  for (const accountState of ["guest", "guest-pending"] as const) {
    for (const money of [null, <button key="preset" data-header-preset="">Preset</button>]) {
      const html = at("/", <DesktopHeader account={null} accountState={accountState} buy={null} money={money} />);
      assert.match(html, /data-header-sign-in/);
      assert.doesNotMatch(html, /data-header-(?:money|preset|balance|wallet)/);
    }
  }
});

test("Home's phone header shows the wallet or Sign in, and leaves notifications to the profile menu", () => {
  for (const accountState of ["guest", "guest-pending", "loading", "signed-in"] as const) {
    const wallet = accountState === "signed-in" ? { value: null, today: null } : null;
    const header = new JSDOM(at("/", <PhoneHeader accountState={accountState} homeHref="/" wallet={wallet} />)).window.document.querySelector("header");
    assert.ok(header);
    // The bell moved into the tab bar's profile menu (Jose, 2026-12-11).
    assert.equal(header.querySelector('[aria-label^="Signals"]'), null);
    assert.equal(Boolean(header.querySelector("[data-header-sign-in]")), accountState === "guest" || accountState === "guest-pending");
  }
});

test("UI-01 (OA-8): the shell's viewer from `me`: verified means X is linked", () => {
  const me = { account_id: "a1", callsign: "kai", display_name: "Kai", avatar_url: null, verified: true };
  assert.deepEqual(shellViewerOf(me), { accountId: "a1", callsign: "kai", displayName: "Kai", avatarUrl: null, verified: true });
  assert.equal(shellViewerOf({ ...me, verified: false }).verified, false);
});

test("only pages with a populated right rail reserve a desktop column", () => {
  for (const path of ["/", "/create", "/presale", "/competitions", "/competitions/sui-week", "/claims", "/invites", "/wallet/0x1", "/@kai/followers", "/crew/kai/following", "/p/123", "/sign-in"]) {
    const catalog = shell({ aside: <p>Presale rail</p> }, path);
    assert.match(catalog, /data-no-aside="true"/);
    assert.doesNotMatch(catalog, /Presale rail/);
  }
  assert.match(shell({ aside: <p>Page rail</p> }, "/presale/project"), /Page rail/);
});

test("the toasts stand right under the page's root, where their place above the bars is handed down", () => {
  const page = new JSDOM(at("/feed", <div data-blast-ui=""><FeelProvider><AppShell notificationsHref="/notifications" phoneChrome={null} signedIn viewer={KAI}><p>page</p></AppShell></FeelProvider></div>)).window.document;
  assert.ok(page.querySelector('[data-blast-ui] > section[aria-label="Notifications"]'));
});

test("a right column with nothing in it is not kept, except beside a presale whose side box is on its way", () => {
  const css = readFileSync(new URL("./AppShell.module.css", import.meta.url), "utf8");
  const selectors = [...css.matchAll(/^ {2}(\.(?:shell|main):has\([^{]*\.asideCards:empty[^{]*) \{/gm)].map(([, selector]) => selector!.replace(/:global\((\[[^\]]*\])\)/g, "$1"));
  assert.equal(selectors.length, 2, "the shell gives the column up, and the page the gap beside it");
  const full = (props: Parameters<typeof shell>[0], path: string) => {
    const page = new JSDOM(shell(props, path)).window.document;
    return selectors.map((selector) => page.querySelector(selector) !== null);
  };
  // A parallel slot is an element even when it draws nothing, so only the page itself can tell.
  const Nothing = () => null;
  assert.deepEqual(full({ aside: <Nothing />, children: <SocialNotFound /> }, "/presale/new"), [true, true], "a missing presale");
  assert.deepEqual(full({ aside: null }, "/presale/0x1/receipt/0x2"), [true, true], "a receipt");
  assert.deepEqual(full({ aside: <p>Side box</p> }, "/presale/0x1"), [false, false], "a presale");
  assert.deepEqual(full({ aside: <Nothing />, children: <div data-sale-page="" /> }, "/presale/0x1"), [false, false], "a presale still opening");
  assert.deepEqual(full({ aside: <Nothing />, children: <div data-coin-page="" /> }, "/presale/0x1"), [true, false], "a graduated coin at its sale's address keeps the page's gutter");
});

test("the public leaderboard has its own rail selection and the full page column", () => {
  const page = new JSDOM(shell({}, "/leaderboard")).window.document;
  assert.equal(page.querySelector('nav[aria-label="Primary"] [aria-current="page"]')?.getAttribute("href"), "/leaderboard");
  assert.ok(page.querySelector("[data-no-aside]"));
});
