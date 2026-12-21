import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { cardIdentityKey } from "@blast/core/modules/social/contracts/card-identity.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { ProfileScreen } = await import("./ProfileScreen.tsx");

const noop = () => undefined;
const router = { bfcacheId: "profile-screen-test", back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop };
const KAI = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: false };

test("switching between profile tools keeps one crew card row beside the keyed profile editor", async () => {
  // Keep the identity cached while the row is unmounted, as the app does.
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(cardIdentityKey("kai"), { crew: 1, edition: "quasar", published_card_id: null });
  const host = document.body.appendChild(document.createElement("div"));
  window.history.replaceState(null, "", "/@kai");
  const root = createRoot(host);
  const rows = () => Array.from(host.querySelectorAll("span")).filter((node) => node.textContent === "Quasar card").length;
  try {
    await act(async () => root.render(
      <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
          {/* The real editor sheet is keyed by call sign, as ProfileView passes it. */}
          <ProfileScreen data={{ own: true, pnl: { status: "loading" } }} nowMs={0} onEdit={noop} onShare={noop} profile={KAI} sheet={<span key="kai" />} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    assert.equal(rows(), 1);
    for (const hash of ["#settings", "#claims", "", "#settings", ""]) {
      // The phone menu replaces the entry between tools; a plain hash change stands in for it.
      await act(async () => { window.history.replaceState(null, "", "/@kai" + hash); window.dispatchEvent(new window.Event("hashchange")); });
      assert.equal(rows(), hash ? 0 : 1, `crew card rows after ${hash || "Profile"}`);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    window.history.replaceState(null, "", "/");
  }
});

test("a menu page opens at the top and Profile keeps its place; nothing scrolls to a title or a focused link", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.body.appendChild(document.createElement("div"));
  window.history.replaceState(null, "", "/@kai");
  const root = createRoot(host);
  const scrolls: unknown[] = [];
  const focusOptions: unknown[] = [];
  let intoView = 0;
  const scrollTo = window.scrollTo;
  window.scrollTo = ((options: unknown) => { scrolls.push(options); }) as typeof window.scrollTo;
  t.mock.method(window.HTMLElement.prototype, "scrollIntoView", () => { intoView += 1; });
  const focus = window.HTMLElement.prototype.focus;
  t.mock.method(window.HTMLElement.prototype, "focus", function (this: HTMLElement, options?: FocusOptions) { focusOptions.push(options); focus.call(this, options); });
  try {
    await act(async () => root.render(
      <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
          <ProfileScreen data={{ own: true, pnl: { status: "loading" } }} nowMs={0} onEdit={noop} onShare={noop} profile={{ ...KAI, cover_url: "https://media.blast.fun/social-covers/kai.webp" }} sheet={<span key="kai" />} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    const cover = host.querySelector('[data-profile-board] > article > img');
    assert.ok(cover);
    for (const hash of ["#history", "", "#settings", "#history", ""]) {
      scrolls.length = 0;
      await act(async () => { window.history.replaceState(null, "", "/@kai" + hash); window.dispatchEvent(new window.Event("hashchange")); });
      assert.equal(host.querySelector('[data-profile-board] > article > img'), cover, "the cover stays mounted across profile tools");
      // A menu page opens at the top; Profile stays where the reader left it (Back restores it natively).
      if (hash) assert.deepEqual(scrolls.at(-1), { top: 0, behavior: "instant" }, `top of the page after ${hash}`);
      else assert.equal(scrolls.length, 0, "returning to Profile does not scroll");
      const title = hash === "#history" ? "History" : "Settings";
      if (hash) assert.ok([...host.querySelectorAll("h1, h2")].some((node) => node.textContent === title), `the ${title} title stands where it will be while the page loads`);
    }
    assert.equal(intoView, 0, "no page scrolls a title into view");
    assert.ok(focusOptions.every((options) => (options as FocusOptions | undefined)?.preventScroll === true), "focus never scrolls the page");
  } finally {
    window.scrollTo = scrollTo;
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
          <ProfileScreen data={{ own: false, pnl: { status: "loading" } }} nowMs={0} onEdit={noop} onShare={onShare} profile={KAI} sheet={<span key="kai" />} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    const share = () => [...host.querySelectorAll("button")].find((button) => /^(Share|Link copied)$/.test(button.textContent ?? ""))!;
    assert.equal(host.querySelector('[aria-label="Copy profile link"]'), null, "no second copy control");
    const label = share().querySelector("[data-label]")!;
    assert.equal(label.getAttribute("data-copied-label"), "Link copied", "the confirmation's width is reserved before the press");
    await act(async () => share().click());
    assert.equal(shares, 1);
    assert.equal(share().textContent, "Link copied");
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

test("a server-preloaded month waits for device visibility before showing figures or mounting receipt reads", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { PROFILE_PNL } = await import("../../../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const { useWalletContent } = await import("./WalletView.tsx");
  const client = createTestQueryClient();
  const address = "0x" + "1".repeat(64);
  function Preview() {
    const { summary, panel } = useWalletContent({
      address, nowMs: 1, page: { status: "loading" }, retry: noop,
      month: { address, period: "1m", start_ms: 1, daily_usd: ["0", "123"],
        pnl: { ...PROFILE_PNL, assets: [...PROFILE_PNL.assets], period: "1m" } },
    }, "trades");
    return <>{summary}{panel}</>;
  }
  const html = renderToStaticMarkup(<QueryProvider client={client}><Preview /></QueryProvider>);
  assert.match(html, /aria-busy="true" aria-label="Loading trades"/);
  assert.doesNotMatch(html, /Realized|Daily PnL|Daily cumulative|Trade source/);
  assert.equal(client.getQueryCache().getAll().length, 1);
  client.clear();
});

test("failed account verification in Calls stays stopped until explicit retry", async t => {
  const { useWalletContent } = await import("./WalletView.tsx");
  const { settleQueries } = await import("#web/lib/query/test-client.ts");
  const { useQuery } = await import("@tanstack/react-query");
  const { walletPageQuery } = await import("#web/components/social/profile/wallet-page-client.ts");
  const { loadableOf } = await import("#web/lib/query/seed.ts");
  const { PROFILE_PNL } = await import("../../../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const address = "0x" + "1".repeat(64);
  const query = walletPageQuery(address);
  client.setQueryData(query.queryKey, { address, callsign: "kai", coins: [], pnl: { ...PROFILE_PNL, assets: [] } });
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  function Calls() {
    const wallet = useQuery(query, client);
    return useWalletContent({
      address, nowMs: 1, page: loadableOf(wallet, true), retry: () => void wallet.refetch(),
    }, "calls", true).panel;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryProvider client={client}><Calls /></QueryProvider>));
    for (const reads of [1, 2]) {
      await act(async () => settleQueries(client));
      assert.equal(request.mock.callCount(), reads);
      assert.match(host.textContent ?? "", /Public account unavailable/);
      const retry = host.querySelector("button");
      assert.equal(retry?.textContent, "Try again");
      if (reads === 1) await act(async () => retry!.click());
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});
