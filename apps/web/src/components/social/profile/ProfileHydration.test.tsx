import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { hydrateRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime.js");
const { renderToString } = await import("react-dom/server");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellPortfolioProvider } = await import("#web/components/social/shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("#web/components/social/shell-portfolio-context-model.ts");
const { HeaderExtrasProvider } = await import("#web/components/blast-ui/header-extras.tsx");
const { PROFILE_PNL } = await import("../../../../test/fixtures/social/profile/pnl-fixtures.ts");
const { PORTFOLIO } = await import("../../../../test/fixtures/workspace/parity-fixtures.ts");
const { ProfileView } = await import("#web/app/(app)/(social)/crew/_profile/ProfileView.tsx");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");

const profile = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: true };
const router = { bfcacheId: "hydration-test", push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };

test("session restoration goes from the shared skeleton directly to owner controls and Created, then fills crew and counts", async (t) => {
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) =>
    String(input).includes("/api/social/profiles/kai?include_bio=1")
      ? Promise.resolve(Response.json({ ...profile, portfolio_public: false, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } }))
      : new Promise<Response>(() => {}));
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.me.presales(true), { created: [], positions: [], watchlist: [], coins: [], vestings: [] });
  const address = "0x" + "a".repeat(64);
  const account = {
    ...profile, account_id: "kai", kind: "new" as const, privacy: "private" as const, sharing_since_ms: null,
    onboarding: { shown: true, completed: true },
    wallets: [{ address, kind: "embedded" as const, linked_at_ms: 1 }],
  };
  const snapshot = { ...PORTFOLIO, wallet_sync: PROFILE_PNL.wallet_sync };
  const summary = [...queryKeys.me.portfolioRead(), "wallet", address];
  const full = [...queryKeys.me.portfolioRead(undefined, false), "wallet", address];
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(tree(true));
  const hydrationErrors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, tree(true), { onRecoverableError: (error) => hydrationErrors.push(error) }); });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  function tree(pending: boolean) {
    return (
      <AppRouterContext value={router}><PathnameContext value="/@kai"><QueryProvider client={client}>
        <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <SocialAccountContext value={{ status: pending ? "loading" : "ready", account: pending ? null : account, refresh() {} }}>
          <SocialViewerProvider getAccessToken={async () => "test"} signedIn={!pending} sessionPending={pending} callsign={pending ? null : "kai"}>
            <HeaderExtrasProvider><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><ProfileView nowMs={0} profile={profile} /></ShellPortfolioProvider></HeaderExtrasProvider>
          </SocialViewerProvider>
        </SocialAccountContext>
        </PresetPrefsProvider>
      </QueryProvider></PathnameContext></AppRouterContext>
    );
  }
  async function render(pending: boolean) {
    await act(async () => root.render(tree(pending)));
  }
  assert.deepEqual(hydrationErrors, []);
  assert.ok(container.querySelector('[aria-busy="true"][aria-label="Loading profile"]'));
  assert.equal(container.querySelector('[data-gated="sign-in"]'), null);

  // The counts are a read of their own, so the skeleton holds their width until they land.
  assert.match(container.textContent ?? "", /000 followers/);
  await render(false);
  assert.equal(container.querySelector('[aria-busy="true"]'), null);
  const actions = [...container.querySelectorAll("button")].map((button) => button.textContent);
  assert.ok(actions.includes("Edit"), `the owner's own actions: ${actions.join(", ")}`);
  assert.ok(actions.includes("Share"));
  assert.equal(container.querySelector('[role="tab"]'), null, "the owner's profile is the portfolio, with no nested tabs");
  assert.equal(container.querySelector('[data-gated="sign-in"]'), null);
  await act(async () => {
    client.setQueryData(summary, { ...snapshot, coins: null });
    client.setQueryData(queryKeys.me.pnl(address), { ...PROFILE_PNL, wallet: address });
    client.setQueryData(queryKeys.me.connections.counts("kai", "kai"), { followers: 128, following: 42 });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.match(container.textContent ?? "", /128 followers·42 following/);
  assert.equal(client.getQueryState(full)?.fetchStatus, "fetching", "Profile requests full holdings even while the drawer is closed");
  await act(async () => {
    client.setQueryData(full, snapshot);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  assert.match(container.textContent ?? "", /KSTL/);
  assert.doesNotMatch(container.textContent ?? "", /Reading your positions/);
  assert.match(container.textContent ?? "", /−\$170.00/);
  assert.ok([...container.querySelectorAll("button")].some(button => button.textContent === "PnL by coin"), "PnL by coin opens from the wallet card");
  assert.equal(client.getQueryState(queryKeys.me.presales()), undefined);
  async function visibility(privacy: "private" | "public", public_portfolio: boolean) {
    await act(async () => {
      client.setQueryData(queryKeys.me.settings("kai"), { privacy, public_portfolio });
      await new Promise(resolve => setTimeout(resolve, 10));
    });
  }
  await visibility("private", true);
  assert.match(container.textContent ?? "", /Hidden from visitors: private account/);
  const visitorsSwitch = () => container.querySelector('[role="switch"][aria-labelledby]')?.getAttribute("aria-checked");
  await visibility("public", false);
  assert.match(container.textContent ?? "", /Visitors see portfolio/);
  assert.doesNotMatch(container.textContent ?? "", /Portfolio hidden/, "visibility is a switch on the Portfolio tab, not a status beside the counts");
  assert.equal(visitorsSwitch(), "false");
  const action = (label: string) => [...container.querySelectorAll("button")].find(button => button.textContent === label);
  const preview = action("View as public");
  assert.ok(preview);
  await act(async () => preview.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
  assert.match(container.textContent ?? "", /Kai/);
  assert.doesNotMatch(container.textContent ?? "", /KSTL|Sell|Created|Edit|PnL/);
  assert.equal(container.querySelector("#profile-link-history"), null);
  const exit = action("Exit preview");
  assert.ok(exit);
  await act(async () => exit.click());
  assert.equal(container.querySelector("#profile-link-profile")?.getAttribute("aria-current"), "page");
  await visibility("public", true);
  assert.equal(visitorsSwitch(), "true");
  const presales = container.querySelector<HTMLAnchorElement>("#profile-link-presales");
  assert.ok(presales, "Presales is a page in the profile menu");
  await act(async () => { presales.click(); await import("#web/app/(app)/(social)/crew/_profile/ProfilePresales.tsx"); });
  await waitFor(() => [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Created"), "Presales page");
  const created = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Created");
  assert.ok(created, "the owner can reach created presales from Profile");
  await act(async () => created.click());
  assert.equal(client.getQueryState(queryKeys.me.presales())?.fetchStatus, "fetching");
  assert.equal(client.getQueryState(queryKeys.me.accountHistory(address)), undefined);
  const history = container.querySelector<HTMLAnchorElement>("#profile-link-history");
  assert.ok(history);
  await act(async () => {
    history.click();
    await import("#web/app/(app)/(social)/crew/_profile/ProfileHistory.tsx");
  });
  assert.equal(history.getAttribute("aria-current"), "page");
  assert.equal(client.getQueryState(queryKeys.me.accountHistory(address))?.fetchStatus, "fetching");
});
