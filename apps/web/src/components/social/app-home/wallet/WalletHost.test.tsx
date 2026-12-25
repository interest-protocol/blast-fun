import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider, useShellActions } = await import("#web/components/blast-ui/shell-actions.tsx");
const { SocialViewerProvider } = await import("../../SignInGate");
const { SocialAccountContext } = await import("../../use-social-account");
const { openWallet, PageWallet, showWallet, WalletHost } = await import("./index.ts");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

/** A signed-in trader's page whose reads never answer. */
async function mountHost(t: TestContext, frame: "phone" | "desktop", host = <WalletHost frame={frame} />) {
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

// First in this file: afterwards the forms' code is here.
test("a download that hangs closes the wallet, and opens it once the code has come", async (t) => {
  let timeUp: (() => void) | undefined;
  const native = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) => {
    if (ms === 20_000) timeUp ??= run;
    return native(run, ms);
  }) as typeof setTimeout);
  await mountHost(t, "desktop");
  act(() => openWallet("withdraw"));
  assert.match(openWindows()[0]!.textContent!, /Loading your wallet/);
  await act(async () => timeUp!());
  await waitFor(() => openWindows().length === 0, "the wallet to close");
  await act(async () => openWallet("withdraw"));
  await waitFor(() => document.querySelector('input[aria-label="Search your coins"]'), "the Withdraw form");
});

for (const frame of ["phone", "desktop"] as const) {
  test(`a press on the wallet shows its ${frame} window before the forms' code is here`, async (t) => {
    await mountHost(t, frame);
    // Not awaited: what shows here is what the press itself draws.
    act(() => openWallet());
    assert.equal(openWindows().length, 1);
    assert.match(openWindows()[0]!.textContent!, /Deposit.*Withdraw.*Bridge/);
    act(() => openWallet("deposit"));
    await waitFor(() => document.querySelector('[role="status"]')?.textContent?.includes("Loading your address"), "the deposit form's own wait");
  });
}

/** A payment that needs money first: its button runs the page's Deposit. */
function Payment() {
  const run = useShellActions();
  return <button data-pay="" onClick={() => run("openDeposit")} type="button">Add 5 SUI</button>;
}

/** Presses the open window's button of that name. */
async function closeWith(name: string) {
  const button = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name);
  assert.ok(button, `a button named ${name}`);
  await act(async () => button.click());
}

for (const home of [false, true]) {
  test(`a payment opens the wallet's Deposit once, ${home ? "on Home" : "on another desktop page"}`, async (t) => {
    await mountHost(t, "desktop", <><Payment /><PageWallet home={home} />{home && <WalletHost frame="desktop" />}</>);
    await act(async () => document.querySelector<HTMLElement>("[data-pay]")!.click());
    assert.equal(openWindows().length, 1);
    assert.equal(openWindows()[0]!.id, "wal-sheet");
    assert.equal(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent, "Deposit");
  });
}

test("on the phone, Back from a payment's Deposit returns to the page, and from the wallet's to the wallet", async (t) => {
  await mountHost(t, "phone", <WalletHost frame="phone" />);
  await act(async () => openWallet());
  await act(async () => showWallet("deposit"));
  await closeWith("Back to wallet");
  await waitFor(() => openWindows().length === 1 && /Deposit.*Withdraw/.test(openWindows()[0]!.textContent!), "the wallet sheet");
  await act(async () => showWallet(null));
  await waitFor(() => openWindows().length === 0, "the wallet to close");
  await act(async () => openWallet("deposit"));
  await closeWith("Back");
  await waitFor(() => openWindows().length === 0, "the page");
});
