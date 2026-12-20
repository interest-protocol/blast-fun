import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import Link from "next/link";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { FeelProvider } from "#web/components/blast-feel/FeelProvider.tsx";
import { CoinPageWallet } from "./CoinPageWallet";
import { AppShell } from "./AppShell";
import { DesktopHeader } from "./blocks/home/desktop/DesktopHeader";
import { PhoneHeader } from "./blocks/home/phone/PhoneHeader";
import type { PortfolioSummaryState } from "./portfolio";
import type { ShellViewer } from "./shell-viewer";
import { shellViewerOf } from "./shell-viewer";

const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
const at = (pathname: string, node: ReactNode) =>
  renderToStaticMarkup(
    <AppRouterContext value={router}>
      <PathnameContext value={pathname}>{node}</PathnameContext>
    </AppRouterContext>,
  );

const KAI: ShellViewer = { accountId: "a-kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };

const READY: PortfolioSummaryState = { status: "ready", summary: { total_usd: 4_760.34, today: { usd: 224.81, pct: 4.96 } } };

function shell(props: Partial<Parameters<typeof AppShell>[0]> = {}, pathname = "/feed"): string {
  return at(
    pathname,
    <FeelProvider>
      <AppShell portfolio={READY} signInHref="/sign-in?next=%2F" signedIn viewer={KAI} {...props}>
        <p>page</p>
      </AppShell>
    </FeelProvider>,
  );
}

test("More reads as current on a tool's page and only there", () => {
  const trigger = (pathname: string) => new JSDOM(shell({}, pathname)).window.document.querySelector('nav[aria-label="Primary"] [aria-label="More"]')!;
  assert.equal(trigger("/feed").getAttribute("aria-haspopup"), "menu");
  for (const path of ["/vesting", "/vesting/new", "/airdrop"]) assert.equal(trigger(path).getAttribute("data-current"), "true", path);
  assert.equal(trigger("/history").getAttribute("data-current"), null);
  assert.equal(trigger("/feed").getAttribute("data-current"), null);
  assert.equal(trigger("/leaderboard").getAttribute("data-current"), null);
});

test("the rail is the helmet, Launch, then Home, Swap, Leaderboard, More and Search, then feedback, theme, the bell and Settings at its foot, each named beside its icon", () => {
  const html = shell();
  const document = new JSDOM(html).window.document;
  const rail = document.querySelector('nav[aria-label="Primary"]')!;
  const [brand, ...places] = [...rail.children].filter((child) => !child.classList.contains("railFooter"));
  assert.equal(brand.getAttribute("aria-label"), "Blast home");
  assert.equal(brand.getAttribute("href"), "/");
  assert.equal(brand.textContent, "Blast");
  assert.deepEqual(places.map((item) => item.getAttribute("aria-label")), ["Launch", "Home", "Swap", "Leaderboard", "More", "Search"]);
  // The open rail's names are decorative: each control keeps its own accessible name, and no tooltip is left.
  assert.ok(places.every((item) => item.classList.contains("navItem") && item.querySelector("svg") && item.querySelector('.navLabel[aria-hidden="true"]')?.textContent === item.getAttribute("aria-label")));
  assert.equal(rail.querySelector("[data-base-ui-tooltip-trigger], [data-popup-open]"), null);
  const foot = [...rail.querySelectorAll(".railFooter > *")];
  assert.deepEqual(foot.map((item) => item.getAttribute("aria-label")), ["Send feedback", "Dark theme", "Notifications", "Settings"]);
  assert.deepEqual(foot.map((item) => item.querySelector(".navLabel")?.textContent), ["Send feedback", "Theme", "Notifications", "Settings"]);
  // Settings opens the profile's Settings tool, as the account menus do.
  assert.match(rail.querySelector('a[aria-label="Settings"]')?.getAttribute("href") ?? "", /^\/@[^#]+#settings$/);
  assert.equal(rail.getAttribute("data-open"), null, "the rail rests closed on the first paint");
  assert.equal(rail.querySelector('a[aria-label="Home"]')?.getAttribute("aria-current"), "page");
  assert.equal(rail.querySelector('button[aria-label="Swap"]')?.getAttribute("aria-haspopup"), "dialog");
  assert.equal(rail.querySelector('button[aria-label="Search"]')?.getAttribute("aria-keyshortcuts"), "/");
  assert.equal(rail.querySelector('[aria-label="Hotkeys"]'), null, "no board shortcuts outside Home");
  assert.equal(rail.querySelector('button[aria-label="Search"] kbd')?.textContent, "/", "Search shows its key in the open rail");
  assert.equal(rail.querySelectorAll("kbd").length, 1);
  assert.doesNotMatch(rail.outerHTML, /href="\/competitions"|href="\/presale"|Profile|Collapse sidebar/);
  const bar = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  assert.match(bar, /<button(?=[^>]*aria-keyshortcuts="\/")(?=[^>]*aria-label="Search")(?=[^>]*title="Search \(\/\)")[^>]*>/);
  // The phone header leads to Sound through Profile, including before hydration.
  assert.equal(document.querySelector('button[aria-label^="Sound, music "]'), null);
  const other = new JSDOM(shell({}, "/settings")).window.document;
  assert.equal(other.querySelector('button[aria-label^="Sound, music "]'), null);
  assert.ok(other.querySelector('header button[aria-label="Account menu"][aria-haspopup="menu"]'));
  const guest = new JSDOM(shell({ signedIn: false, viewer: null }, "/settings")).window.document;
  assert.ok(guest.querySelector('header button[aria-label="Profile menu"][aria-haspopup="menu"]'));
  assert.ok(guest.querySelector('header a.topbarSignin'));
  assert.equal(guest.querySelector('nav[aria-label="Primary"] a[aria-label="Settings"]'), null, "a visitor has no Settings");
  assert.equal(other.querySelector("audio"), null, "the player is created only after opt-in");
  assert.doesNotMatch(html, /cozy-vinyl-groove\.mp3/, "never requests the track on page load");
});

test("the phone tab bar floats on the kit's thick glass; the flush desktop rail stays on the page", () => {
  const document = new JSDOM(shell()).window.document;
  const tabs = document.querySelector('nav[aria-label="Tabs"]');
  const rail = document.querySelector('nav[aria-label="Primary"]');
  assert.ok(tabs && rail);
  assert.ok(tabs.classList.contains("k-glass-thick"), "the tab bar is thick glass");
  assert.ok(tabs.classList.contains("glass-bar"), "the tab bar takes the thin blur over the scrolling list");
  assert.ok(!rail.classList.contains("k-glass-thick"), "the flush rail draws the page background, not glass");
});

test("the account bar puts the bell, then the wallet pill and the account; Launch heads the rail", () => {
  const html = shell();
  const rail = html.slice(html.indexOf('<nav aria-label="Primary"'), html.indexOf("</nav>"));
  assert.ok(!rail.includes("data-nav-bal"));
  // Launch is the rail's outlined pill, straight under the helmet and above Home (Jose, 2026-12-08).
  assert.match(rail, /aria-label="Blast home"[\s\S]*?<\/a><a(?=[^>]*aria-label="Launch")(?=[^>]*class="navItem railLaunch")(?=[^>]*href="\/launch")[^>]*><svg[\s\S]*?>Launch<\/span><\/a><a(?=[^>]*aria-label="Home")/);
  const bar = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.doesNotMatch(bar, /Total balance/);
  assert.match(bar, /data-nav-bal=""><span class="balanceExact">\$4,760\.34<\/span>/);
  assert.ok(bar.indexOf("Notifications") < bar.indexOf("data-nav-bal") && bar.indexOf("data-nav-bal") < bar.indexOf("Account menu"));
  assert.doesNotMatch(bar, /href="\/launch"/, "the top bar no longer carries Launch");
  assert.doesNotMatch(bar, /Fund|class="button deposit"/);
  assert.match(bar, /<button(?=[^>]*aria-label="Portfolio value, \$4,760\.34)(?=[^>]*data-ui-size="chip")(?=[^>]*data-ui-disclosure="")[^>]*class="button accountBalance"/);
  for (const pathname of ["/feed", "/presale", "/notifications", "/competitions", "/create"]) {
    assert.equal(new JSDOM(shell({}, pathname)).window.document.querySelector("main .pageWallet"), null);
  }
  const coin = at("/coin/0x1", <AppShell portfolio={READY} signInHref="/sign-in" signedIn viewer={KAI}><div><Link href="/">Back</Link><CoinPageWallet /></div><h1>Coin detail</h1></AppShell>);
  const coinMain = new JSDOM(coin).window.document.querySelector("main")!;
  const coinWallet = coinMain.querySelector(".pageWallet")!;
  assert.match(coinWallet.textContent!, /\$4,760\.34/);
  assert.equal(coinWallet.previousElementSibling?.textContent, "Back");
  assert.equal(coinMain.querySelectorAll(".pageWallet").length, 1);
  assert.ok(!bar.includes('USD') && !bar.includes('today'));
});

test("the site's shell has no Blast Mode control", () => {
  const { document } = new JSDOM(shell()).window;
  assert.equal(document.querySelector('[aria-label="Blast mode" i]'), null);
  assert.equal(document.querySelector('[aria-keyshortcuts="B F"]'), null);
});

test("balance loading, unavailable and zero states retain the amount control without a label", () => {
  for (const portfolio of [{ status: "loading" }, { status: "unavailable" }, { status: "ready", summary: { total_usd: 0, today: null } }] as const) {
    const html = shell({ portfolio });
    const bar = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    assert.match(bar, /class="button accountBalance"/);
    assert.doesNotMatch(bar, /Total balance/);
    if (portfolio.status === "loading") {
      assert.match(bar, /Portfolio value, Loading…/);
      assert.match(bar, /data-nav-bal=""><span aria-hidden="true" class="balancePlaceholder"><\/span>/);
    } else {
      const expected = portfolio.status === "unavailable" ? "Unavailable" : "$0.00";
      assert.ok(bar.includes(`class="balanceExact">${expected}</span>`));
    }
  }
});

test("one notification bell in the account bar exposes unread state and retains page navigation", () => {
  const html = shell({ unreadCount: 3 });
  const bar = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  assert.match(bar, /<button aria-label="Notifications, 3 unread" title="Notifications" data-ui-icon="" type="button" class="button iconButton nb" data-ui-button="" data-ui-size="chip" data-ui-variant="ghost">.*?<em aria-hidden="true" class="badgeDot">3<\/em>/s);
  assert.equal([...html.matchAll(/title="Notifications"/g)].length, 1);
  assert.ok(!html.includes("data-unread"));
  const none = shell({ unreadCount: 0 });
  assert.match(none, /aria-label="Notifications"[^>]*class="button iconButton nb"/);
  assert.ok(!none.includes("badgeDot"));
  assert.match(shell({ unreadCount: 100 }), /class="badgeDot">99\+<\/em>/);
  const page = shell({ notificationsHref: "/notifications" }, "/notifications");
  // The page link is the shared icon link at the chip size, the same control as the button form.
  assert.match(page, /<a(?=[^>]*aria-current="page")(?=[^>]*aria-label="Notifications")(?=[^>]*class="button iconButton nb")(?=[^>]*data-ui-size="chip")(?=[^>]*data-ui-variant="ghost")(?=[^>]*href="\/notifications")[^>]*>/);
  assert.ok(!page.includes('class="icon-btn nb"'), "the bell no longer uses the legacy square");
  const guest = new JSDOM(shell({ signedIn: false, viewer: null })).window.document;
  assert.equal(guest.querySelector('[data-shell-topbar] [aria-label^="Notifications"]'), null);
  assert.ok(guest.querySelector('[data-shell-rail] [aria-label="Notifications"]'));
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
    assert.equal(header.querySelector('[aria-label^="Notifications"]'), null);
    assert.equal(Boolean(header.querySelector("[data-header-sign-in]")), accountState === "guest" || accountState === "guest-pending");
  }
});

test("signed in: the account menu has one trigger, the top bar's avatar, where a visitor sees Sign in", () => {
  const html = shell();
  const document = new JSDOM(html).window.document;
  assert.equal(document.querySelectorAll('button[aria-label="Account menu"]').length, 1);
  assert.ok(document.querySelector('header button.topbarAvatar[aria-label="Account menu"]'));
  assert.equal(document.querySelector('nav[aria-label="Primary"] [aria-label="Account menu"]'), null);
  assert.match(html, /class="button accountBalance"/);
  assert.ok(!html.includes(">Sign in<"));
  const visitor = new JSDOM(shell({ signedIn: false, viewer: null })).window.document;
  assert.equal(visitor.querySelector('[aria-label="Account menu"]'), null);
  assert.ok(visitor.querySelector("header a.topbarSignin"));
});

test("the account avatar marks the viewer's profile and Settings", () => {
  for (const path of ["/@kaimoreno", "/crew/kaimoreno", "/settings"]) {
    const document = new JSDOM(shell({}, path)).window.document;
    assert.equal(document.querySelector("button.topbarAvatar")?.getAttribute("data-current"), "true", path);
  }
  for (const path of ["/", "/@nova"]) {
    const document = new JSDOM(shell({}, path)).window.document;
    assert.equal(document.querySelector('button.topbarAvatar[data-current="true"]'), null, path);
  }
});



test("visitors get one Sign in and no private balance; session loading never flashes Sign in", () => {
  const html = shell({ signedIn: false, viewer: null });
  assert.match(html, /class="btn btn-ink topbarSignin" href="\/sign-in\?next=%2F">Sign in<\/a>/);
  assert.equal([...html.matchAll(/>Sign in</g)].length, 1);
  assert.doesNotMatch(html, /Sign in to see your wallet|class="accountMessage"/);
  assert.ok(!html.includes('data-nav-bal'));
  for (const props of [{ signedIn: true, viewer: null }, { signedIn: false, viewer: null, viewerLoading: true }]) {
    const loading = shell(props);
    assert.ok(!loading.includes('>Sign in<') && !loading.includes('data-nav-bal'));
  }
});

test("unresolved authentication shows only a quiet, inaccessible account placeholder", () => {
  for (const signedIn of [false, true]) {
    for (const viewer of [null, KAI]) {
      const html = shell({ signedIn, viewer, viewerLoading: true });
      const bar = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
      assert.match(bar, /<div aria-hidden="true" class="accountPlaceholder"><\/div>/);
      assert.doesNotMatch(bar, /balancePlaceholder|avatarPlaceholder|Account menu|Sign in|data-nav-bal|\$0\.00|role="status"|Loading (?:account|balance|profile)/);
      assert.equal([...bar.matchAll(/<button/g)].length, signedIn ? 2 : 1, "Search is visible in the markup and Notifications needs a signed-in session");
      assert.doesNotMatch(bar, />Launch</, "Launch stays in the rail while the account loads");
    }
  }
});



test("UI-01: Home's right column has its header and the collapse/expand pair; other pages hold only their cards", () => {
  const home = shell({ aside: <div className="card">x</div> });
  assert.match(home, /<aside aria-label="Trending coins"[^>]*id="aside"/);
  assert.match(home, /<h2>Trending coins<\/h2><span class="asideActs"><button aria-controls="aside" aria-expanded="true" aria-label="Collapse trending coins"[^>]*title="Collapse"/);
  assert.match(home, /aria-label="Expand trending coins"[^>]*title="Expand"/);
  // R3-77 (OA-41 `.ah-acts`): the column's own controls come before the collapse button.
  const withActions = shell({ aside: <div className="card">x</div>, asideActions: <button data-cards="" type="button" /> });
  assert.match(withActions, /<h2>Trending coins<\/h2><span class="asideActs"><button data-cards="" type="button"><\/button><button aria-controls="aside"[^>]*aria-label="Collapse trending coins"/);
  assert.ok(!shell({ aside: <div className="card">x</div>, asideActions: <button data-cards="" type="button" /> }, "/settings").includes("data-cards"), "only Home's column has a header");
  assert.match(home, /data-home="true"/);
  const settings = shell({ aside: <div className="card">wallet</div> }, "/settings");
  assert.ok(!settings.includes("Collapse trending coins"));
});

test("the phone bar is Home, Swap, a raised Launch, Search and Profile", () => {
  const tabsOf = (html: string) => html.slice(html.indexOf('<nav aria-label="Tabs"'), html.indexOf('</nav>', html.indexOf('<nav aria-label="Tabs"')));
  const navOf = (html: string) => new JSDOM(tabsOf(html)).window.document.querySelector('nav[aria-label="Tabs"]')!;
  const nav = navOf(shell({}, "/settings"));
  const controls = [...nav.querySelectorAll("a, button")];
  assert.deepEqual(controls.map((control) => control.getAttribute("aria-label") ?? control.textContent), ["Home", "Swap", "Launch", "Search", "Your profile"]);
  assert.ok(controls.every((control) => control.querySelector("svg") && !control.textContent), "icons only, named by their labels");
  const launch = nav.querySelector("a.tabLaunch")!;
  assert.equal(launch.getAttribute("href"), "/launch");
  assert.ok(launch.querySelector('span[aria-hidden="true"] svg'));
  assert.equal(nav.querySelector('button[aria-label="Search"]')?.getAttribute("aria-haspopup"), "dialog");
  assert.equal(nav.querySelector('a[aria-label="Your profile"]')?.getAttribute("href"), "/@kaimoreno");
  assert.equal(nav.querySelector('a[aria-label="Your profile"]')?.getAttribute("aria-current"), "page", "Settings belongs to Profile");
  assert.ok(nav.querySelector('a[aria-label="Your profile"] .tabAvatar .av'), "a signed-in profile tab shows the avatar");
  assert.doesNotMatch(tabsOf(shell()), /More|Bonding|Presales|href="\/presale"/);
  assert.equal(navOf(shell({}, "/launch")).querySelector("a.tabLaunch")?.getAttribute("aria-current"), "page");
  assert.equal(navOf(shell({}, "/coin/0x1")).querySelector('a[href="/"]')?.getAttribute("aria-current"), "page", "coin pages belong to Home");
  // On Home, a signed-in Profile tab opens a menu: Profile, and the quick buy amount.
  const homeProfile = navOf(shell()).querySelector('button[aria-label="Profile menu"]')!;
  assert.equal(homeProfile.getAttribute("aria-haspopup"), "menu");
  assert.ok(homeProfile.querySelector(".tabAvatar .av"));
  assert.equal(navOf(shell()).querySelector('a[aria-label="Your profile"]'), null);
  const setup = navOf(shell({ viewer: { ...KAI, callsign: null } }, "/launch"));
  assert.equal(setup.querySelector('a[aria-label="Your profile"]')?.getAttribute("href"), "/settings");
  const visitor = navOf(shell({ signedIn: false, viewer: null }));
  assert.equal(visitor.querySelector('a[aria-label="Your profile"]')?.getAttribute("href"), "/sign-in?next=%2F");
  assert.ok(visitor.querySelector('a[aria-label="Your profile"] .tabAvatar svg'));
  assert.doesNotMatch(shell().slice(shell().indexOf("<header"), shell().indexOf("</header>")), /aria-label="More"/);
});

test("an account failure or missing signed-in account offers retry without an onboarding step", () => {
  const error = shell({ viewer: null, viewerError: true, onRetryAccount: () => undefined });
  assert.match(error, /Your account could not load/);
  assert.match(error, />Try again<\/button>/);
  assert.doesNotMatch(error, /Loading profile|>Sign in</);
  const missing = shell({ viewer: null });
  assert.match(missing, />Try again<\/button>/);
  assert.doesNotMatch(missing, /Loading profile|>Sign in<|Set up/);
});

test("UI-01 (OA-8): the shell's viewer from `me`: verified means X is linked", () => {
  const me = { account_id: "a1", callsign: "kai", display_name: "Kai", avatar_url: null, verified: true };
  assert.deepEqual(shellViewerOf(me), { accountId: "a1", callsign: "kai", displayName: "Kai", avatarUrl: null, verified: true });
  assert.equal(shellViewerOf({ ...me, verified: false }).verified, false);
});


test("the collapsed expand button precedes the coin stack in DOM order", () => {
  const html = shell({ aside: <div className="card">x</div>, asideMini: <div role="group" aria-label="Your coins">coins</div> });
  assert.ok(html.indexOf('aria-label="Expand trending coins"') < html.indexOf('aria-label="Your coins"'));
});

test("the presale catalog and competitions use full width while presale details retain their aside", () => {
  for (const path of ["/presale", "/competitions", "/competitions/sui-week"]) {
    const catalog = shell({ aside: <p>Presale rail</p> }, path);
    assert.match(catalog, /data-no-aside="true"/);
    assert.doesNotMatch(catalog, /Presale rail/);
  }
  assert.match(shell({ aside: <p>Presale rail</p> }, "/presale/project"), /Presale rail/);
});

test("the avatar is a 36px chip (44px on touch and phones)", async () => {
  const { readFileSync } = await import("#web/test/css-design-px.ts");
  const css = readFileSync(new URL("./AppShell.module.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.topbarAvatar \{[^}]*width: 36px;[^}]*height: 36px;/);
  assert.match(css, /@media \(max-width: 760px\), \(pointer: coarse\) \{\s*\.topbarAvatar \{ width: 44px; height: 44px; \}/);
});

test("the public leaderboard has its own rail selection and the full page column", () => {
  const page = new JSDOM(shell({}, "/leaderboard")).window.document;
  assert.equal(page.querySelector('nav[aria-label="Primary"] [aria-current="page"]')?.getAttribute("href"), "/leaderboard");
  assert.ok(page.querySelector("[data-no-aside]"));
});
