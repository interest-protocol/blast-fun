import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { LinkWalletChoice } from "./link-wallet-flow";
import type { UnlinkAttempt } from "./use-unlink-wallet";

const { document } = installTestDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { UnlinkWalletSheet } = await import("./UnlinkWalletSheet");
type Props = Parameters<typeof UnlinkWalletSheet>[0];

const SUIET: LinkWalletChoice = { id: "suiet", name: "Suiet", kind: "external" };

type Shown = Pick<Props, "app" | "known" | "name" | "wallets"> & Partial<Pick<Props, "onConfirm" | "signer">>;

async function mount(t: TestContext, props: Shown) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const base = { address: `0x${"88".repeat(32)}`, callsign: "trader", closesAccount: false, deleteAccount: false };
  const render = (next: Shown) =>
    act(async () =>
      root.render(
        <UnlinkWalletSheet
          {...base}
          onConfirm={async () => null}
          // Unless a test names another signer, the unlinked wallet signs itself (an older server).
          signer={{ address: base.address, blast: false, app: next.app, name: next.name }}
          {...next}
          onClose={() => undefined}
          onRetry={() => undefined}
        />,
      ),
    );
  await render(props);
  let mounted = true;
  const unmount = async () => {
    if (!mounted) return;
    mounted = false;
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);
  };
  t.after(unmount);
  return { render, unmount };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent.includes(label));

test("unlink with the linked app installed: one button signs with it", async (t) => {
  await mount(t, { app: "Suiet", known: SUIET, name: "Suiet", wallets: [SUIET] });
  assert.ok(dialog()?.textContent.includes("Suiet asks for one signature"));
  assert.equal(button("Unlink wallet")?.disabled, false);
});

test("unlink explains wallet discovery and enables the same button when the wallet is found", async (t) => {
  const { render } = await mount(t, { app: "Suiet", known: undefined, name: "Suiet", wallets: null });
  const unlink = button("Unlink wallet");
  assert.equal(unlink?.disabled, true);
  assert.equal(dialog()?.querySelector('[role="status"]')?.textContent, "Finding Sui wallets…");
  assert.doesNotMatch(dialog()?.textContent ?? "", /asks for one signature/);

  await render({ app: "Suiet", known: SUIET, name: "Suiet", wallets: [SUIET] });
  assert.equal(button("Unlink wallet"), unlink);
  assert.equal(unlink?.disabled, false);
  assert.doesNotMatch(dialog()?.textContent ?? "", /Finding Sui wallets/);
  assert.match(dialog()?.textContent ?? "", /Suiet asks for one signature/);
});

test("unlink when the linked app is not installed here: the trader picks the app that holds it", async (t) => {
  await mount(t, { app: "Phantom", known: undefined, name: "Phantom", wallets: [SUIET] });
  assert.ok(dialog()?.textContent.includes("Pick the app that holds it."));
  assert.equal(button("Unlink wallet"), undefined);
  assert.ok(button("Suiet"));
});

test("unlink when the wallet list failed: retry instead of a button that cannot sign", async (t) => {
  await mount(t, { app: "Suiet", known: undefined, name: "Suiet", wallets: "unavailable" });
  assert.equal(button("Unlink wallet"), undefined);
  assert.ok(button("Try again"));
});

test("unlink when the picker reloads: it keeps its place instead of flipping back to the button", async (t) => {
  const { render } = await mount(t, { app: "Phantom", known: undefined, name: "Phantom", wallets: [SUIET] });
  await render({ app: "Phantom", known: undefined, name: "Phantom", wallets: null });
  assert.equal(button("Unlink wallet"), undefined);
  assert.ok(document.querySelector('[aria-label="Finding Sui wallets"]'));
});

test("unlink when the linked app no longer holds the address: every wallet is offered", async (t) => {
  await mount(t, { app: "Suiet", known: SUIET, name: "Suiet", onConfirm: async () => "Switch Suiet to 0x8888…8888. Code: request_failed. Reference: sample.", wallets: [SUIET] });
  await act(async () => button("Unlink wallet")?.click());
  assert.ok(dialog()?.textContent.includes("Switch Suiet"));
  assert.doesNotMatch(dialog()?.textContent ?? "", /Code:|Reference:|request_failed/);
  assert.equal(button("Unlink wallet"), undefined);
  assert.ok(button("Suiet"));
});

test("the picked wallet announces the unlink request in flight", async (t) => {
  let finish: ((result: string | null) => void) | undefined;
  await mount(t, {
    app: null,
    known: undefined,
    name: "External wallet",
    wallets: [SUIET],
    onConfirm(_choice, attempt) {
      attempt.sending = true;
      attempt.onSend?.();
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  await act(async () => button("Suiet")?.click());
  assert.equal(button("Cancel")?.disabled, true);
  assert.ok(dialog()?.querySelector('button[aria-busy="true"] [aria-label="Unlinking wallet"]'));
  await act(async () => finish?.(null));
});

test("leaving Settings cancels an unlink before sending", async (t) => {
  let attempt: UnlinkAttempt | undefined;
  let finish: ((result: string | null) => void) | undefined;
  const { unmount } = await mount(t, {
    app: "Suiet",
    known: SUIET,
    name: "Suiet",
    wallets: [SUIET],
    onConfirm(_choice, started) {
      attempt = started;
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  await act(async () => button("Unlink wallet")?.click());
  assert.equal(attempt?.cancelled, false);
  await unmount();
  assert.equal(attempt?.cancelled, true);
  await act(async () => finish?.(null));
});

const SIGNED_IN = `0x${"77".repeat(32)}`;

test("the signed-in wallet confirms an unlink of another wallet: one button in its app, named in the lead", async (t) => {
  await mount(t, {
    app: "Phantom",
    known: SUIET,
    name: "Phantom",
    wallets: [SUIET],
    signer: { address: SIGNED_IN, blast: false, app: "Suiet", name: "Suiet", via: "session" },
  });
  assert.match(dialog()?.textContent ?? "", /Unlink Phantom wallet\?/);
  assert.match(dialog()?.textContent ?? "", /Confirm in Suiet with your signed-in wallet 0x77777777…77777777\. No gas\./);
  assert.equal(button("Unlink wallet")?.disabled, false);
});

test("the signed-in wallet's app missing here: the trader picks the app that holds the signed-in wallet", async (t) => {
  await mount(t, {
    app: "Phantom",
    known: undefined,
    name: "Phantom",
    wallets: [SUIET],
    signer: { address: SIGNED_IN, blast: false, app: "Slush", name: "Slush", via: "session" },
  });
  assert.match(dialog()?.textContent ?? "", /Pick the app that holds your signed-in wallet 0x77777777…77777777 to confirm\./);
  assert.ok(button("Suiet"));
});

test("an X or Google sign-in confirms with its Blast wallet: no app to find, the button is ready", async (t) => {
  let picked: LinkWalletChoice | undefined | null = null;
  await mount(t, {
    app: null,
    known: undefined,
    name: "External wallet",
    wallets: null,
    signer: { address: SIGNED_IN, blast: true, app: null, name: "Blast wallet", via: "session" },
    onConfirm: async (choice) => { picked = choice; return null; },
  });
  assert.match(dialog()?.textContent ?? "", /Your Blast wallet confirms it\. No gas\./);
  assert.equal(dialog()?.querySelector('[role="status"]'), null, "no wallet search");
  assert.equal(button("Unlink wallet")?.disabled, false);
  await act(async () => button("Unlink wallet")?.click());
  assert.equal(picked, undefined, "nothing to pick");
});

test("a Blast wallet that could not sign keeps its button to try again, never a wallet search", async (t) => {
  await mount(t, {
    app: null,
    known: undefined,
    name: "External wallet",
    wallets: null,
    signer: { address: SIGNED_IN, blast: true, app: null, name: "Blast wallet", via: "session" },
    onConfirm: async () => "Your Blast wallet couldn't sign here. Sign in again, then try again. Nothing was unlinked.",
  });
  await act(async () => button("Unlink wallet")?.click());
  assert.match(dialog()?.querySelector('[role="alert"]')?.textContent ?? "", /couldn't sign here/);
  assert.equal(button("Unlink wallet")?.disabled, false);
  assert.equal(document.querySelector('[aria-label="Finding Sui wallets"]'), null);
});

test("a session on another wallet cannot unlink: the sheet names the main wallet's sign-in and only closes", async (t) => {
  const { MainWalletOnlySheet } = await import("./UnlinkWalletSheet");
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => { await act(async () => root.unmount()); container.parentNode?.removeChild(container); });
  const show = (props: Parameters<typeof MainWalletOnlySheet>[0]) => act(async () => root.render(<MainWalletOnlySheet {...props} />));

  const lost = `0x${"5e".repeat(32)}`;
  await show({ address: lost, blast: true, main: SIGNED_IN, name: "External wallet", onClose: () => undefined });
  assert.match(dialog()?.textContent ?? "", /Only your Blast wallet can unlink External wallet 0x5e5e5e5e…5e5e5e5e\. Sign in with X or Google, then unlink it\./);
  assert.equal(button("Unlink wallet"), undefined, "nothing to sign here");
  assert.ok(button("Close"));

  await show({ address: lost, blast: false, main: SIGNED_IN, name: "Slush", onClose: () => undefined });
  assert.match(dialog()?.textContent ?? "", new RegExp(`Only your main wallet ${SIGNED_IN.slice(0, 10)}…${SIGNED_IN.slice(-8)} can unlink Slush 0x5e5e5e5e…5e5e5e5e\\.`));
});
