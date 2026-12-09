import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { LinkWalletChoice } from "./link-wallet-flow";

const { document } = installTestDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { UnlinkWalletSheet } = await import("./UnlinkWalletSheet");
type Props = Parameters<typeof UnlinkWalletSheet>[0];

const SUIET: LinkWalletChoice = { id: "suiet", name: "Suiet", kind: "external" };

type Shown = Pick<Props, "app" | "known" | "name" | "wallets"> & Partial<Pick<Props, "onConfirm">>;

async function mount(t: TestContext, props: Shown): Promise<(next: Shown) => Promise<void>> {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const base = { address: `0x${"88".repeat(32)}`, callsign: "trader", closesAccount: false, deleteAccount: false };
  const render = (next: Shown) =>
    act(async () =>
      root.render(<UnlinkWalletSheet {...base} onConfirm={async () => null} {...next} onClose={() => undefined} onRetry={() => undefined} />),
    );
  await render(props);
  t.after(async () => {
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);
  });
  return render;
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent.includes(label));

test("unlink with the linked app installed: one button signs with it", async (t) => {
  await mount(t, { app: "Suiet", known: SUIET, name: "Suiet", wallets: [SUIET] });
  assert.ok(dialog()?.textContent.includes("Suiet asks for one signature"));
  assert.equal(button("Unlink wallet")?.disabled, false);
});

test("unlink explains wallet discovery and enables the same button when the wallet is found", async (t) => {
  const render = await mount(t, { app: "Suiet", known: undefined, name: "Suiet", wallets: null });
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
  const render = await mount(t, { app: "Phantom", known: undefined, name: "Phantom", wallets: [SUIET] });
  await render({ app: "Phantom", known: undefined, name: "Phantom", wallets: null });
  assert.equal(button("Unlink wallet"), undefined);
  assert.ok(document.querySelector('[aria-label="Finding Sui wallets"]'));
});

test("unlink when the linked app no longer holds the address: every wallet is offered", async (t) => {
  await mount(t, { app: "Suiet", known: SUIET, name: "Suiet", onConfirm: async () => "Switch Suiet to 0x8888…8888", wallets: [SUIET] });
  await act(async () => button("Unlink wallet")?.click());
  assert.ok(dialog()?.textContent.includes("Switch Suiet"));
  assert.equal(button("Unlink wallet"), undefined);
  assert.ok(button("Suiet"));
});
