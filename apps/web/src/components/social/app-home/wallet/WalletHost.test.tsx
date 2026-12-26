import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactElement } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { slowCode } from "../../../../../test/fixtures/social/slow-code.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const formsCode = slowCode({ loader: "wallet-code.ts", load: "loadWallet", warm: "warmWallet", code: new URL("./OpenWallet.tsx", import.meta.url) });

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider } = await import("#web/components/blast-ui/shell-actions.tsx");
const { SocialViewerProvider } = await import("../../SignInGate");
const { SocialAccountContext } = await import("../../use-social-account");
const { openWallet, showWallet, WalletHost } = await import("./index.ts");
const { ShellWallet } = await import("./ShellWallet.tsx");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

/** A signed-in trader's page whose reads never answer. */
async function mountHost(t: TestContext, host: ReactElement) {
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
        <ShellActionsProvider>{host}</ShellActionsProvider>
      </SocialViewerProvider>
    </SocialAccountContext></AppRouterContext>)));
}

const openWindows = () => [...document.querySelectorAll('[role="dialog"]')].filter((dialog) => dialog.getAttribute("aria-hidden") !== "true");

const onTab = () => document.activeElement?.matches('#wal-sheet [role="tab"][aria-selected="true"]');

// First in this file: afterwards the forms' code is here.
test("a download that hangs closes the wallet, and the next opening keeps the keyboard until its code has come", async (t) => {
  let timeUp: (() => void) | undefined;
  const native = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) => {
    if (ms === 20_000) timeUp ??= run;
    return native(run, ms);
  }) as typeof setTimeout);
  await mountHost(t, <WalletHost frame="desktop" />);
  const buttons = document.body.appendChild(document.createElement("div"));
  t.after(() => buttons.remove());
  buttons.innerHTML = '<button data-header-balance="ready">$5</button><button>Withdraw</button>';
  const opener = buttons.querySelector<HTMLButtonElement>("button:last-child")!;
  opener.focus();
  let returned = 0;
  opener.addEventListener("focus", () => { returned += 1; });

  formsCode.arrives = new Promise(() => {});
  await act(async () => openWallet("withdraw"));
  assert.match(openWindows()[0]!.textContent!, /Loading your wallet/);
  await waitFor(() => openWindows()[0]!.contains(document.activeElement), "the keyboard in the window");
  await act(async () => timeUp!());
  await waitFor(() => openWindows().length === 0 && document.activeElement === opener, "the wallet to close and the keyboard to go back");
  assert.equal(returned, 1);

  const code = Promise.withResolvers<void>();
  formsCode.arrives = code.promise;
  t.after(() => code.resolve());
  await act(async () => openWallet("withdraw"));
  await waitFor(onTab, "the keyboard on the wallet's tab while its code is on its way");
  code.resolve();
  await waitFor(() => document.querySelector('input[aria-label="Search your coins"]'), "the Withdraw form");
  await waitFor(onTab, "the keyboard on the wallet's tab");
  assert.equal(returned, 1, "the button behind the window did not get the keyboard");
  await act(async () => document.querySelector<HTMLElement>('#wal-sheet [aria-label="Close"]')!.click());
  await waitFor(() => openWindows().length === 0 && document.activeElement === opener, "the wallet to close and the keyboard to go back");
  assert.equal(returned, 2);
});

for (const frame of ["phone", "desktop"] as const) {
  test(`a press on the wallet shows its ${frame} window before the forms' code is here`, async (t) => {
    await mountHost(t, <WalletHost frame={frame} />);
    // Not awaited: what shows here is what the press itself draws.
    act(() => openWallet());
    assert.equal(openWindows().length, 1);
    assert.match(openWindows()[0]!.textContent!, /Deposit.*Withdraw.*Bridge/);
    act(() => openWallet("deposit"));
    await waitFor(() => document.querySelector('[role="status"]')?.textContent?.includes("Loading your address"), "the deposit form's own wait");
  });
}

test("on a phone Deposit goes back to the wallet it was opened from, and closes when a page opened it alone", async (t) => {
  await mountHost(t, <WalletHost frame="phone" />);
  const press = (name: string) => act(async () => {
    [...openWindows().at(-1)!.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") ?? button.textContent)!.trim() === name)!.click();
  });
  const titles = () => openWindows().map((dialog) => dialog.querySelector("h2")?.textContent);

  await act(async () => openWallet());
  await press("Deposit");
  await waitFor(() => titles().at(-1) === "Deposit", "Deposit over the wallet");
  await press("Back to wallet");
  await waitFor(() => openWindows().length === 1 && titles()[0] !== "Deposit", "the wallet again");
  await act(async () => showWallet(null));

  await act(async () => openWallet("deposit"));
  await waitFor(() => titles().at(-1) === "Deposit", "Deposit alone");
  await press("Close");
  await waitFor(() => openWindows().length === 0, "the page");
});

for (const phone of [false, true]) {
  test(phone ? "outside Home the phone's header keeps the one wallet" : "outside Home a press opens Home's wallet on a desktop", async (t) => {
    const match = window.matchMedia;
    t.mock.method(window, "matchMedia", (query: string) => query === SHELL_PHONE_QUERY ? { ...match(query), matches: phone } : match(query));
    await mountHost(t, <ShellWallet />);
    assert.equal(openWindows().length, 0);
    act(() => openWallet("withdraw"));
    assert.equal(openWindows().length, phone ? 0 : 1);
    if (!phone) assert.match(openWindows()[0]!.textContent!, /Withdraw/);
  });
}
