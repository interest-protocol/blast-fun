import assert from "node:assert/strict";
import test from "node:test";

import type { SocialMeAccount } from "@blast/core/web/contracts/me.ts";
import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider, useShellActions } = await import("#web/components/blast-ui/shell-actions.tsx");
const { ToastProvider, useToast } = await import("#web/components/blast-ui/Toasts.tsx");
const { SocialAccountContext } = await import("../use-social-account");
const { SocialViewerProvider } = await import("../SignInGate");
const { WalletUnlinkHost } = await import("./WalletUnlinkHost");
const { showUnavailableWallet, connectLinkedWallet } = await import("../wallet-switch-recovery");

const external = `0x${"ab".repeat(32)}`;
const embedded = `0x${"cd".repeat(32)}`;
const account: SocialMeAccount = {
  account_id: "kai", callsign: "kai", kind: "new", display_name: null, avatar_url: null, x_handle: null,
  verified: false, onboarding: { shown: true, completed: true }, privacy: "private", sharing_since_ms: null,
  wallets: [
    { address: embedded, kind: "embedded", linked_at_ms: 1 },
    { address: external, kind: "external", linked_at_ms: 2 },
  ],
};

test("a missing wallet offers confirmation for the exact linked address without signing or sending a request", async (t) => {
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") sent.push(url);
    return Response.json({ id: "com.mystenlabs.suiwallet.web", walletName: "Slush", icon: "data:image/svg+xml;base64,PHN2Zy8+", enabled: true });
  });
  assert.equal(await connectLinkedWallet(external, "external"), "unavailable");
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  let run!: ReturnType<typeof useShellActions>;
  let toast!: ShowToast;
  function Probe() {
    run = useShellActions();
    toast = useToast();
    return <WalletUnlinkHost />;
  }
  await act(async () => root.render(
    <SocialAccountContext value={{ status: "ready", account, refresh() {} }}>
      <SocialViewerProvider signedIn accountId={account.account_id} callsign={account.callsign} getAccessToken={async () => "test-token"}>
        <ShellActionsProvider><ToastProvider><Probe /></ToastProvider></ShellActionsProvider>
      </SocialViewerProvider>
    </SocialAccountContext>,
  ));
  const dialog = () => document.querySelector('[role="dialog"]');
  for (const address of [embedded, `0x${"ef".repeat(32)}`]) {
    await act(async () => { run("openWalletUnlink", address); });
    assert.equal(dialog(), null);
  }
  await act(async () => showUnavailableWallet(toast, external, () => true, run));
  const button = await waitFor(() => [...container.querySelectorAll("button")].find((item) => item.textContent === "Unlink"), "Unlink action");
  assert.match(container.textContent!, /Reconnect or unlink it/);
  assert.ok(button.closest("[data-sonner-toast]")?.querySelector('[aria-label="Dismiss"]'));
  assert.equal(dialog(), null);
  await act(async () => button.click());
  const sheet = await waitFor(dialog, "unlink confirmation");
  assert.match(sheet.textContent!, /0xabababab…abababab/);
  assert.doesNotMatch(sheet.textContent!, /0xcdcdcdcd|Close account/);
  assert.deepEqual(sent, []);
});

test("a stale toast cannot open an unlink confirmation for another viewer", () => {
  let click: (() => void) | undefined;
  showUnavailableWallet((_, options) => { click = options?.action?.onClick; }, external, () => false, () => assert.fail("stale action"));
  assert.ok(click);
  click();
});
