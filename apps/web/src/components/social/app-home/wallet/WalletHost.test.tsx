import assert from "node:assert/strict";
import test from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider } = await import("#web/components/blast-ui/shell-actions.tsx");
const { SocialViewerProvider } = await import("../../SignInGate");
const { SocialAccountContext } = await import("../../use-social-account");
const { openWallet, showWallet, WalletHost } = await import("./index.ts");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

for (const frame of ["phone", "desktop"] as const) {
  test(`a press on the wallet shows its ${frame} window before the forms' code is here`, async (t) => {
    t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
    const client = createTestQueryClient();
    const container = document.body.appendChild(document.createElement("div"));
    container.setAttribute("data-blast-ui", "");
    const root = createRoot(container);
    t.after(async () => {
      await act(async () => { showWallet(null); root.unmount(); });
      container.remove();
      client.clear();
    });
    await act(async () => root.render(withQueryClient(client,
      <AppRouterContext value={router}><SocialAccountContext value={{ status: "loading", account: null, refresh() {} }}>
        <SocialViewerProvider signedIn accountId="kai" callsign="kai" getAccessToken={async () => "test-token"}>
          <ShellActionsProvider><WalletHost frame={frame} /></ShellActionsProvider>
        </SocialViewerProvider>
      </SocialAccountContext></AppRouterContext>)));
    const open = () => [...document.querySelectorAll('[role="dialog"]')].filter((dialog) => dialog.getAttribute("aria-hidden") !== "true");
    // Not awaited: what shows here is what the press itself draws.
    act(() => openWallet());
    assert.equal(open().length, 1);
    assert.match(open()[0]!.textContent!, /Deposit.*Withdraw.*Bridge/);
    act(() => openWallet("deposit"));
    await waitFor(() => document.querySelector('[role="status"]')?.textContent?.includes("Loading your address"), "the deposit form's own wait");
  });
}
