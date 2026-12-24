import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";
import { cardIdentityKey } from "@blast/core/modules/social/contracts/card-identity.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { ProfileScreen } = await import("./ProfileScreen.tsx");
const { LOADING_READ } = await import("./use-profile-read.ts");
const { PENDING_WALLETS } = await import("./use-profile-wallets.ts");

const noop = () => undefined;
const router = { bfcacheId: "profile-screen-test", back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop };
const LOADING = { wallets: PENDING_WALLETS, read: LOADING_READ };
const KAI = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: false };

test("the identity, with its crew number and wallets, stays the same through every profile tool", async () => {
  // Keep the identity cached while the row is unmounted, as the app does.
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(cardIdentityKey("kai"), { crew: 1, edition: "quasar", published_card_id: null });
  const host = document.body.appendChild(document.createElement("div"));
  window.history.replaceState(null, "", "/@kai");
  const root = createRoot(host);
  const crew = () => Array.from(host.querySelectorAll("button")).filter((node) => node.textContent === "Crew #0001");
  try {
    await act(async () => root.render(
      <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
          {/* The real editor sheet is keyed by call sign, as ProfileView passes it. */}
          <ProfileScreen data={{ own: true, ...LOADING }} nowMs={0} onEdit={noop} onShare={noop} profile={KAI} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    const [tag] = crew();
    const identity = host.querySelector('[aria-labelledby="profile-name"]');
    assert.ok(tag && identity);
    // The owner's menu comes before the wallets, so it keeps its place while they load.
    const menu = identity.querySelector('nav[aria-label="Account"]')!;
    const wallet = identity.querySelector('[aria-label="Wallet"]')!;
    assert.ok(menu.compareDocumentPosition(wallet) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    for (const hash of ["#settings", "#claims", "", "#settings", ""]) {
      // The phone menu replaces the entry between tools; a plain hash change stands in for it.
      await act(async () => { window.history.replaceState(null, "", "/@kai" + hash); window.dispatchEvent(new window.Event("hashchange")); });
      assert.deepEqual(crew(), [tag], `one crew number after ${hash || "Profile"}`);
      assert.equal(host.querySelector('[aria-labelledby="profile-name"]'), identity);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    window.history.replaceState(null, "", "/");
  }
});

test("a menu page opens where it starts and Profile keeps its place; nothing scrolls to a title or a focused link", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.body.appendChild(document.createElement("div"));
  window.history.replaceState(null, "", "/@kai");
  const root = createRoot(host);
  const scrolls: unknown[] = [];
  const focusOptions: unknown[] = [];
  let intoView = 0;
  // Where the page starts, from the top of the screen: past it, then still above it. On a desktop that is the identity;
  // on a phone it is not drawn with a menu page, so the page starts at that page's own links, over its content.
  let start = -300;
  let phone = false;
  const isCover = (node: HTMLElement) => node.localName === "section";
  const drawn = (node: HTMLElement) => !(phone && isCover(node));
  const topOf = (node: HTMLElement) => {
    if (isCover(node)) return phone ? start - 500 : start;
    return node.matches("nav") && phone ? start : start + 90;
  };
  t.mock.method(window, "scrollTo", () => assert.fail("never the top of the page"));
  t.mock.method(window, "scrollBy", (options: unknown) => { scrolls.push(options); });
  const starts = (node: HTMLElement) => node.dataset.profileStart !== undefined;
  const { getClientRects, getBoundingClientRect } = window.HTMLElement.prototype;
  t.mock.method(window.HTMLElement.prototype, "getClientRects", function (this: HTMLElement) { return starts(this) ? drawn(this) ? [{}] : [] : getClientRects.call(this); });
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) { return starts(this) ? { top: topOf(this) } : getBoundingClientRect.call(this); });
  t.mock.method(window.HTMLElement.prototype, "scrollIntoView", () => { intoView += 1; });
  const focus = window.HTMLElement.prototype.focus;
  t.mock.method(window.HTMLElement.prototype, "focus", function (this: HTMLElement, options?: FocusOptions) { focusOptions.push(options); focus.call(this, options); });
  try {
    await act(async () => root.render(
      <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
          <ProfileScreen data={{ own: true, ...LOADING }} nowMs={0} onEdit={noop} onShare={noop} profile={{ ...KAI, cover_url: "https://media.blast.fun/social-covers/kai.webp" }} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    const cover = host.querySelector('[data-profile-board] > article > img');
    assert.ok(cover);
    for (const [hash, at, narrow] of [["#history", -300], ["", -300], ["#settings", 120], ["#history", -40, true], ["", 0]] as const) {
      scrolls.length = 0;
      start = at;
      phone = narrow ?? false;
      await act(async () => { window.history.replaceState(null, "", "/@kai" + hash); window.dispatchEvent(new window.Event("hashchange")); });
      assert.equal(host.querySelector('[data-profile-board] > article > img'), cover, "the cover stays mounted across profile tools");
      // Up to where the page starts, never past it, and not at all for a reader who is above it. Back restores Profile natively.
      assert.deepEqual(scrolls, hash && at < 0 ? [{ top: at, behavior: "instant" }] : [], `after ${hash || "Profile"} from ${at}`);
      const title = hash === "#history" ? "History" : "Settings";
      if (hash) assert.ok([...host.querySelectorAll("h1, h2")].some((node) => node.textContent === title), `the ${title} title stands where it will be while the page loads`);
    }
    // Back and Forward through real entries: Profile is left alone, and a menu page only ever moves up to its start.
    const travel = (go: () => void) => act(async () => {
      const moved = new Promise(resolve => window.addEventListener("hashchange", resolve, { once: true }));
      go();
      await moved;
    });
    start = -300;
    await act(async () => host.querySelector<HTMLElement>("#profile-link-history")!.click());
    assert.equal(window.location.hash, "#history");
    scrolls.length = 0;
    await travel(() => window.history.back());
    assert.equal(window.location.hash, "");
    assert.deepEqual(scrolls, [], "Back scrolls nothing itself: the browser puts the reader where they were");
    start = 40;
    await travel(() => window.history.forward());
    assert.equal(window.location.hash, "#history");
    assert.deepEqual(scrolls, [], "Forward to a page whose start is in view moves nothing");
    assert.equal(intoView, 0, "no page scrolls a title into view");
    assert.ok(focusOptions.every((options) => (options as FocusOptions | undefined)?.preventScroll === true), "focus never scrolls the page");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    window.history.replaceState(null, "", "/");
  }
});

test("Share copies the link where there is no share sheet and says so in place, its width held from the start", async () => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.body.appendChild(document.createElement("div"));
  window.history.replaceState(null, "", "/@kai");
  const root = createRoot(host);
  let shares = 0;
  // ProfileView's shareProfile answers "copied" when it put the link on the clipboard; a closed sheet is "dismissed".
  let outcome: "copied" | "dismissed" = "copied";
  const onShare = async () => { shares += 1; return outcome; };
  try {
    await act(async () => root.render(
      <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
          <ProfileScreen data={{ own: false, ...LOADING }} nowMs={0} onEdit={noop} onShare={onShare} profile={KAI} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    const share = () => [...host.querySelectorAll("button")].find((button) => /^(Share|Link copied)$/.test(button.getAttribute("aria-label") ?? ""))!;
    assert.equal(host.querySelector('[aria-label="Copy profile link"]'), null, "no second copy control");
    const label = share().querySelector("[data-label]")!;
    assert.equal(label.getAttribute("data-copied-label"), "Copied", "the confirmation's width is reserved before the press");
    await act(async () => share().click());
    assert.equal(shares, 1);
    assert.equal(share().textContent, "Copied");
    assert.match(host.textContent ?? "", /Copied to clipboard/, "a screen reader hears it");
    outcome = "dismissed";
    await act(async () => { share().click(); });
    assert.equal(share().textContent, "Share", "a closed share sheet confirms nothing");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    window.history.replaceState(null, "", "/");
  }
});

test("who you both follow arrives below Follow, Share and the wallet, so none of them moves", async () => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <QueryProvider client={client}><SocialViewerProvider signedIn callsign="mira" getAccessToken={async () => "token"}>
          <ProfileScreen data={{ own: false, ...LOADING }} nowMs={0} onEdit={noop} onShare={noop} profile={KAI} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    const identity = host.querySelector('[aria-labelledby="profile-name"]')!;
    const line = identity.lastElementChild!;
    assert.equal(line.textContent, "", "nothing is said before the read ends");
    assert.ok(identity.querySelector('[aria-label="Wallet"]')!.compareDocumentPosition(line) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    await act(async () => { client.setQueryData(queryKeys.me.mutuals("kai"), { accounts: [{ callsign: "theo", display_name: "Theo", avatar_url: null }], total: 1 }); });
    await waitFor(() => line.textContent === "Followed by Theo", "the line to arrive in the place it had");
    assert.equal(identity.lastElementChild, line);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

test("a profile leads out to every place its owner linked, and only its owner is offered to add them", async () => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const edits: unknown[] = [];
  const show = (own: boolean, profile: object) => act(async () => root.render(
    <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
      <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
        <ProfileScreen data={{ own, ...LOADING }} nowMs={0} onEdit={(field) => { edits.push(field); }} onShare={noop} profile={{ ...KAI, ...profile }} />
      </SocialViewerProvider></QueryProvider>
    </PresetPrefsProvider></PathnameContext></AppRouterContext>,
  ));
  const add = () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Add links");
  const out = () => [...host.querySelectorAll('[aria-labelledby="profile-name"] a[target="_blank"]')].map((link) => [link.textContent, link.getAttribute("href")]);
  try {
    await show(false, {});
    assert.equal(add(), undefined);
    await show(true, {});
    await act(async () => add()!.click());
    assert.deepEqual(edits, ["links"]);
    await show(true, { x_handle: "kai_x", links: { telegram: "kai_tg", youtube: "@kai", pump: "kai_pump", fomo: "kai" } });
    assert.equal(add(), undefined);
    assert.deepEqual(out(), [
      ["@kai_x", "https://x.com/kai_x"],
      ["Telegram", "https://t.me/kai_tg"],
      ["YouTube", "https://www.youtube.com/@kai"],
      ["Pump.fun", "https://pump.fun/profile/kai_pump"],
      ["Fomo", "https://fomo.family/profile/kai"],
    ]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

test("failed account verification in Calls stays stopped until explicit retry", async t => {
  const { WalletView } = await import("./WalletView.tsx");
  const { settleQueries } = await import("#web/lib/query/test-client.ts");
  const { walletPageQuery } = await import("#web/components/social/profile/wallet-page-client.ts");
  const { PROFILE_PNL } = await import("../../../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const address = "0x" + "1".repeat(64);
  client.setQueryData(walletPageQuery(address).queryKey, { address, callsign: "kai", coins: [], pnl: { ...PROFILE_PNL, assets: [] } });
  let checks = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (new URL(String(input), "http://127.0.0.1").pathname === "/api/social/wallets/" + address) checks += 1;
    return new Response(null, { status: 404 });
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AppRouterContext value={router}><PathnameContext value={"/wallet/" + address}><QueryProvider client={client}>
      <WalletView address={address} initial={Promise.resolve(null)} nowMs={1} />
    </QueryProvider></PathnameContext></AppRouterContext>));
    await act(async () => settleQueries(client));
    checks = 0;
    await act(async () => [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(tab => tab.textContent === "Calls")!.click());
    for (const reads of [1, 2]) {
      await act(async () => settleQueries(client));
      const panel = host.querySelector('[role="tabpanel"]:not([hidden])')!;
      assert.equal(checks, reads);
      assert.match(panel.textContent ?? "", /Calls could not load/);
      const retry = [...panel.querySelectorAll("button")].find(button => button.textContent === "Try again")!;
      if (reads === 1) await act(async () => retry.click());
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});
