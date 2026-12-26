import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactElement } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { slowCode } from "../../../../../test/fixtures/social/slow-code.ts";
import { installTestDom, recordAnimations, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const formsCode = slowCode({ loader: "wallet-code.ts", load: "loadWallet", warm: "warmWallet", code: new URL("./OpenWallet.tsx", import.meta.url) });

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useState } = await import("react");
const { Sheet } = await import("#web/components/blast-ui/Sheet.tsx");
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

const onTab = () => document.activeElement?.matches('#wal-sheet [role="tab"][aria-selected="true"]');

// First in this file: afterwards the forms' code is here.
test("a download that hangs closes the wallet, and the next opening keeps the keyboard until its code has come", async (t) => {
  let timeUp: (() => void) | undefined;
  const native = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) => {
    if (ms === 20_000) timeUp ??= run;
    return native(run, ms);
  }) as typeof setTimeout);
  await mountHost(t, "desktop");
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

/** A payment in a sheet: it closes itself and asks for Deposit in the same press. */
function SheetPayment() {
  const run = useShellActions();
  const [open, setOpen] = useState(false);
  return <>
    <button data-open-payment="" onClick={() => setOpen(true)} type="button">Buy</button>
    <Sheet labelledBy="payment-title" onRequestClose={() => setOpen(false)} open={open}>
      <h2 id="payment-title">Buy ALON</h2>
      <button data-pay="" onClick={() => { setOpen(false); run("openDeposit"); }} type="button">Add 5 SUI</button>
    </Sheet>
  </>;
}

test("a payment in a sheet opens Deposit once that sheet is gone, and the focus stays in Deposit", async (t) => {
  const motion = recordAnimations();
  await mountHost(t, "desktop", <><SheetPayment /><PageWallet home={false} /></>);
  const press = (selector: string) => act(async () => { const button = document.querySelector<HTMLElement>(selector)!; button.focus(); button.click(); });
  await press("[data-open-payment]");
  await act(async () => motion.finishAll());
  await press("[data-pay]");
  assert.equal(document.querySelector("#wal-sheet"), null, "the closing sheet would cover it");
  await act(async () => motion.finishAll());
  await waitFor(() => document.querySelector("#wal-sheet")?.contains(document.activeElement), "the focus in Deposit");
  assert.equal(document.querySelector("#payment-title"), null);
  assert.equal(openWindows().length, 1);
});

test("a payment's Deposit is called off when its sheet comes back, or the page changes while it closes", async (t) => {
  const motion = recordAnimations();
  await mountHost(t, "desktop", <><SheetPayment /><PageWallet home={false} /></>);
  const press = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
  const finish = () => act(async () => motion.finishAll());
  await press("[data-open-payment]");
  await finish();
  await press("[data-pay]");
  await press("[data-open-payment]");
  await finish();
  assert.ok(document.querySelector("#payment-title"), "the sheet is back");
  await act(async () => document.querySelector<HTMLElement>("#payment-title")!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await finish();
  assert.equal(document.querySelector("#payment-title"), null);
  assert.equal(document.querySelector("#wal-sheet"), null, "closing it later asks for nothing");

  const page = window.location.pathname;
  t.after(() => window.history.replaceState(null, "", page));
  await press("[data-open-payment]");
  await finish();
  await press("[data-pay]");
  window.history.replaceState(null, "", "/another-page");
  await finish();
  assert.equal(document.querySelector("#payment-title"), null);
  assert.equal(document.querySelector("#wal-sheet"), null, "another page did not ask");
});

for (const phone of [false, true]) {
  test(phone ? "outside Home the phone's header keeps the one wallet" : "outside Home a press opens Home's wallet on a desktop", async (t) => {
    const match = window.matchMedia;
    t.mock.method(window, "matchMedia", (query: string) => query === SHELL_PHONE_QUERY ? { ...match(query), matches: phone } : match(query));
    await mountHost(t, "desktop", <PageWallet home={false} />);
    assert.equal(openWindows().length, 0);
    act(() => openWallet("withdraw"));
    assert.equal(openWindows().length, phone ? 0 : 1);
    if (!phone) assert.match(openWindows()[0]!.textContent!, /Withdraw/);
  });
}
