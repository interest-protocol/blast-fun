import assert from "node:assert/strict";
import test from "node:test";
import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";
import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { SocialMePresales } from "@blast/core/modules/social/contracts/profile-page.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { PortfolioScreen } = await import("./PortfolioScreen.tsx");
const { default: PortfolioLoading } = await import("../../../app/(app)/(social)/portfolio/loading.tsx");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { PrivySessionContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { ShellPortfolioProvider } = await import("../shell-portfolio-context.tsx");
const { useShellPortfolio } = await import("../use-shell-portfolio.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { walletIdentityScope } = await import("../queries.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { portfolioPath, portfolioTabAt } = await import("#web/components/blast-ui/portfolio-navigation.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { setPortfolioTab } = await import("./portfolio-tab.ts");

const account: SocialMeAccount = {
  account_id: "priority-owner", kind: "new", callsign: "pilot", display_name: null, avatar_url: null,
  x_handle: null, verified: false, onboarding: { shown: true, completed: true }, privacy: "private",
  sharing_since_ms: null, wallets: [],
};

test("warm Portfolio navigation shows its saved total and starts private reads once, after the page arrives", async (t) => {
  const href = "/portfolio?tab=coins";
  window.history.replaceState({}, "", href);
  const client = createTestQueryClient();
  const portfolio: SocialPortfolio = {
    balances: { usdc: { atoms: "125340000", usd: "125.34" }, sui: { atoms: "0", usd: "0.00" } },
    positions: [], commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [], coin_summary: { value_usd: "0.00", known_value_usd: "0.00", today: null },
    vesting: null, totals: null, trend: null, prices_as_of_ms: null, unavailable: [],
  };
  client.setQueryData(queryKeys.me.portfolio(), portfolio);

  const originalFetch = globalThis.fetch;
  const reads: string[] = [];
  globalThis.fetch = async (input) => {
    const href = input instanceof Request ? input.url : String(input);
    const url = new URL(href, window.location.href);
    if (url.pathname.startsWith("/api/social/me/")) {
      reads.push(url.pathname + url.search);
    }
    return new Response(null, { status: 503 });
  };
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => {
      setShellPref("amountsHidden", false);
      root.unmount();
    });
    container.remove();
    client.clear();
    globalThis.fetch = originalFetch;
  });
  const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
  const getAccessToken = async () => "portfolio-fixture-token";
  const otherSession = {
    ...privySessionValue(null, true, async () => { throw new Error("The fixture never starts Privy."); }, () => () => undefined),
    authenticated: true,
  };
  function Route({ loading }: Readonly<{ loading: boolean }>) {
    const shell = useShellPortfolio({ enabled: true, accountId: account.account_id, getAccessToken });
    return <ShellPortfolioProvider value={shell}>
      {loading ? <PortfolioLoading /> : <PortfolioScreen nowMs={0} />}
    </ShellPortfolioProvider>;
  }
  const render = (loading: boolean, bothWallets = false, linkedAccount = account) => act(async () => root.render(
    <QueryProvider client={client}><AppRouterContext value={router}>
      <PrivySessionContext value={bothWallets ? otherSession : null}>
        <SocialAccountContext value={{ status: "ready", account: linkedAccount, refresh() {} }}>
          <SocialViewerProvider signedIn callsign={account.callsign} getAccessToken={getAccessToken} sessionIdentity="wallet">
            <Route loading={loading} />
          </SocialViewerProvider>
        </SocialAccountContext>
      </PrivySessionContext>
    </AppRouterContext></QueryProvider>,
  ));

  await render(true);
  assert.equal(reads.length, 0);
  assert.equal(window.location.pathname + window.location.search, href);
  const preview = container.querySelector('[data-route-loading="portfolio"][aria-busy="true"]');
  assert.match(preview?.textContent ?? "", /\$125\.34/);
  await act(async () => setShellPref("amountsHidden", true));
  assert.doesNotMatch(preview?.textContent ?? "", /\$125\.34/);
  await act(async () => setShellPref("amountsHidden", false));

  await render(true, true);
  assert.doesNotMatch(preview?.textContent ?? "", /\$125\.34/);
  assert.equal(reads.length, 0);

  await render(false);
  const expected = [
    "/api/social/me/portfolio/coins?page=1&q=&hide_small=true&wallet=active",
    "/api/social/me/presales?view=positions",
    "/api/social/me/rewards?limit=5",
    "/api/social/me/settings",
  ];
  await waitFor(() => reads.length >= expected.length, "the landed page's private reads");
  assert.deepEqual(reads.sort(), expected);
  assert.equal(window.location.search, "");

  const activeAddress = `0x${"a".repeat(64)}`;
  const otherAddress = `0x${"b".repeat(64)}`;
  const identity = (sessionIdentity: string | undefined, callsign: string | null) => queryKeys.me.walletIdentity(walletIdentityScope({ sessionIdentity, callsign }));
  client.setQueryData(identity("wallet", account.callsign), { address: activeAddress, signer: "wallet", fee: "sponsored" });
  client.setQueryData(identity(undefined, null), { address: otherAddress, signer: "privy", fee: "sponsored" });
  await render(false, true);
  await waitFor(() => container.querySelectorAll("#pfBody2 h3").length > 0 && container.textContent?.includes("All accounts"), "wallet holdings filter");
  const groups = container.querySelectorAll("#pfBody2 section[aria-label]");
  assert.equal(groups.length, 1, "Portfolio opens with the account menu selection");
  assert.match(groups[0]!.textContent ?? "", /Active/);
  await render(false, false, { ...account, wallets: [
    { kind: "slush", address: activeAddress, linked_at_ms: 1 }, { kind: "embedded", address: otherAddress, linked_at_ms: 2 },
  ] });
  const switched = `0x${"c".repeat(64)}`;
  await act(async () => client.setQueryData(identity("wallet", account.callsign), { address: switched, signer: "wallet", fee: "sponsored" }));
  await waitFor(() => reads.some(path => path.includes("/portfolio/coins?") && path.endsWith(`wallet=${switched}`))
    && reads.some(path => path.includes("/portfolio?") && path.includes(`wallet=${switched}`)), "summary and holdings scoped to the new address under the same account");
});

test("the real screen keeps shared holdings and the balance header across Claims and history navigation", async (t) => {
  window.history.replaceState({}, "", "/portfolio");
  const client = createTestQueryClient();
  const holdings: SocialMePresales = {
    created: [], positions: [], watchlist: [], coins: [],
    vestings: [{
      schedule_id: "0x" + "01".repeat(32), symbol: "TEST", total: "1000", claimed: "0", claimable: "0", claimable_usd: null,
      start_ms: 0, cliff_end_ms: 60_000, end_ms: 120_000, vested_pct: 0,
      presale: { presale_id: "0xabc", symbol: "TEST", name: "Test", icon_url: "", status: "open", venue: "cetus", start_ms: 0, end_ms: 120_000, fill_pct: 70, quote_symbol: "USDC", quote_decimals: 6, launched_ms: null, first_unlock_ms: null },
    }],
  };
  client.setQueryData(queryKeys.me.presales(true), holdings);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 503 });
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove(); client.clear(); globalThis.fetch = originalFetch;
  });
  const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}>
    <SocialAccountContext value={{ status: "ready", account, refresh() {} }}><SocialViewerProvider signedIn callsign="pilot">
      <PortfolioScreen nowMs={0} />
    </SocialViewerProvider></SocialAccountContext>
  </AppRouterContext></QueryProvider>));
  const hero = container.querySelector("#pfHero");
  assert.ok(hero);
  for (const tab of ["claims", "presales", "coins"] as const) {
    await act(async () => setPortfolioTab(tab));
    assert.equal(container.querySelector("#pfHero"), hero);
    assert.equal(client.getQueryCache().find({ queryKey: queryKeys.me.presales(true), exact: true })?.isActive(), true);
  }
  await act(async () => {
    window.history.replaceState({}, "", "/portfolio/claims");
    window.dispatchEvent(new window.PopStateEvent("popstate"));
  });
  assert.equal(container.querySelector("#pfHero"), hero);
  assert.equal(client.getQueryCache().find({ queryKey: queryKeys.me.presales(true), exact: true })?.isActive(), true);
});

test("all section destinations and legacy claim links are URL addressable", () => {
  for (const tab of ["coins", "presales", "claims"] as const) assert.equal(portfolioTabAt(portfolioPath(tab)), tab);
  assert.equal(portfolioTabAt("/portfolio", "?tab=vestings"), "claims");
  assert.equal(portfolioTabAt("/portfolio", "?tab=invalid"), "coins");
  assert.equal(portfolioTabAt("/vesting/new"), null);
});

test("a legacy claim link canonicalizes without a history entry, and tab links preserve the shell", async (t) => {
  window.history.replaceState({ nextField: "preserved" }, "", "/portfolio?tab=vestings");
  const before = window.history.length;
  const client = createTestQueryClient();
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}><SocialAccountContext value={{ status: "signed_out", account: null, refresh() {} }}><PortfolioScreen nowMs={0} /></SocialAccountContext></AppRouterContext></QueryProvider>));
  assert.equal(window.location.pathname, "/portfolio/claims");
  assert.equal(window.location.search, "");
  assert.equal(window.history.length, before);
  const hero = container.querySelector("#pfHero");
  await act(async () => setPortfolioTab("presales"));
  assert.equal(window.location.pathname, "/portfolio/presales");
  assert.equal(window.history.length, before + 1);
  assert.equal(window.history.state.nextField, "preserved");
  assert.equal(container.querySelector("#pfHero"), hero);
  assert.equal(container.querySelector('[aria-selected="true"]')?.textContent, "Presales");
  // An old Vestings link reached by history still selects Claims, which replaced it.
  await act(async () => { window.history.replaceState({}, "", "/portfolio/vestings"); window.dispatchEvent(new window.PopStateEvent("popstate")); });
  assert.equal(container.querySelector('[aria-selected="true"]')?.textContent, "Claims");
});
