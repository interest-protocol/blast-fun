import assert from "node:assert/strict";
import test from "node:test";

import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@blast/core/web/contracts/settings.ts";
import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialShell } = await import("../SocialShell");
const { SocialAccountContext } = await import("../use-social-account");
const { AppHomeScreen } = await import("./AppHomeScreen");
const { APP_HOME_DEFAULT_PREFS } = await import("./app-home-model");

const account: SocialMeAccount = {
  account_id: "kai", kind: "new", callsign: "kai", display_name: null, avatar_url: null, x_handle: null,
  verified: false, onboarding: { shown: true, completed: true }, privacy: "private", sharing_since_ms: null,
  wallets: [],
};
const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
// Node uses Next Link's Pages entry.
const linkRouter = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};

async function press(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(testEvent("pointerdown", { button: 0, pointerType: "mouse" }));
    element.dispatchEvent(testEvent("mousedown", { button: 0 }));
    element.focus();
    element.dispatchEvent(testEvent("pointerup", { button: 0, pointerType: "mouse" }));
    element.dispatchEvent(testEvent("mouseup", { button: 0 }));
    element.dispatchEvent(testEvent("click", { button: 0, detail: 1 }));
  });
}

test("opening the shell's signed-in account menu on Home warms the profile and saved settings before navigation", async (t) => {
  const profileReads: string[] = [];
  const settingsReads: { authorization: string | null; method: string | undefined }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/social/me/presales?view=positions") {
      profileReads.push(new Headers(init?.headers).get("authorization") ?? "");
      return Response.json({ positions: [], created: [], watchlist: [], coins: [], vestings: [] });
    }
    if (url !== "/api/social/me/settings") return Response.json({}, { status: 404 });
    settingsReads.push({ authorization: new Headers(init?.headers).get("authorization"), method: init?.method });
    return Response.json({
      privacy: "private", sharing_since_ms: null, commit_too_coin_type: null, public_portfolio: false,
      explorer: "suiscan", sound: true, blast_mode_confirm_actions: true, notifications: DEFAULT_NOTIFICATION_PREFERENCES,
    });
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  window.sessionStorage.setItem("blast.settingsSynced", `${account.account_id}:3`);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.sessionStorage.removeItem("blast.settingsSynced");
    client.clear();
  });

  await act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><RouterContext value={linkRouter}><PathnameContext value="/">
      <SocialAccountContext value={{ status: "ready", account, refresh() {} }}>
        <SocialViewerProvider signedIn accountId={account.account_id} callsign={account.callsign} getAccessToken={async () => "test-token"}>
          <SocialShell><AppHomeScreen initial={null} initialPrefs={APP_HOME_DEFAULT_PREFS} nowMs={Date.now()} seeds={null} trading={false} /></SocialShell>
        </SocialViewerProvider>
      </SocialAccountContext>
    </PathnameContext></RouterContext></AppRouterContext>,
  )));
  /*
   * The header is the shell's, drawn once for every page, so the trigger is outside Home's subtree.
   * Home drawing one of its own would mean two headers on the page, which is what this looks for.
   */
  const trigger = container.querySelector<HTMLButtonElement>('[data-shell-desk-header] button[data-header-profile]');
  assert.ok(trigger, "the shell's header owns the visible account trigger");
  assert.equal(container.querySelector('[data-desktop-home] button[data-header-profile]'), null, "Home draws no header of its own");
  assert.deepEqual(settingsReads, [], "a reloaded account does not read settings in the background");
  assert.deepEqual(profileReads, [], "the closed menu does not fetch private profile data");
  await press(trigger);
  await waitFor(() => client.getQueryData(queryKeys.me.presales(true)), "profile data ready before navigation", 1500);
  assert.deepEqual(profileReads, ["Bearer test-token"]);
  await waitFor(() => trigger.getAttribute("aria-expanded") === "true", "the account menu opens", 1500);
  await waitFor(() => settingsReads.length, "a settings read while the menu is open", 1500);
  await waitFor(() => client.getQueryData(queryKeys.me.settings(account.account_id)), "the account-scoped settings response", 1500);
  assert.deepEqual(settingsReads, [{ authorization: "Bearer test-token", method: "GET" }]);
});

/** On 2026-12-23 the left menu's Search, opened on Home before its board had loaded, had no way to Hotkeys. */
test("the left menu's Search leads to Hotkeys on Home before the board has loaded", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 404 }));
  const container = document.body.appendChild(document.createElement("div"));
  container.dataset.blastUi = "";
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { gcTime: Infinity, retry: false } });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
  await act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><RouterContext value={linkRouter}><PathnameContext value="/">
      <SocialViewerProvider callsign={null} signedIn={false}><SocialShell trading={false}>{null}</SocialShell></SocialViewerProvider>
    </PathnameContext></RouterContext></AppRouterContext>,
  )));
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => (node.getAttribute("aria-label") ?? node.textContent) === name);
  await act(async () => button("Search")!.click());
  const entry = await waitFor(() => button("Hotkeys"), "the entry in Search", 5_000);
  await act(async () => entry.click());
  await waitFor(() => button("Search hotkey, /. Change"), "the Hotkeys window", 5_000);
});
