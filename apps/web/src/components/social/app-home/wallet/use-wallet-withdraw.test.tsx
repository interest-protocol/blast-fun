import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import type { WithdrawalPreference } from "./use-wallet-withdraw.ts";
import type { WalletWithdrawView } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useWalletWithdraw } = await import("./use-wallet-withdraw.ts");

async function ready(t: TestContext, initial: WithdrawalPreference = { status: "ready" }) {
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  const recipient = "0x" + "b".repeat(64);
  const send = t.mock.fn(async () => ({ status: "sent", digest: "receipt" } as const));
  let view!: WalletWithdrawView;
  function Form({ preference }: { preference: WithdrawalPreference }) {
    view = useWalletWithdraw({
      preference, active: true, own: "0x" + "a".repeat(64), fee: "sponsored", send, onSent: () => undefined,
      coins: [{ key: "sui", coinType: "0x2::sui::SUI", symbol: "SUI", name: "Sui", decimals: 9,
        atoms: 5_000_000_000n, amount: 5, price: 3, value: 15, iconUrl: null, round: true, presale: null }],
    });
    return null;
  }
  const render = (preference: WithdrawalPreference) => act(async () => root.render(<Form preference={preference} />));
  await render(initial);
  await act(async () => {
    assert.equal(view.step, "list");
    view.onPick("sui");
  });
  await act(async () => {
    assert.equal(view.step, "form");
    view.onAmount("2");
    view.onTo(recipient);
  });
  const form = () => {
    assert.equal(view.step, "form");
    return view;
  };
  return { form, render, send, view: () => view };
}

test("Withdraw starts immediately by default and ignores a second press before React renders", async (t) => {
  const { form, send, view } = await ready(t);
  await act(async () => {
    form().onPress();
    form().onPress();
    assert.equal(send.mock.callCount(), 1);
  });
  const done = view();
  assert.ok(done.step === "done");
  assert.equal(done.digest, "receipt", "the sent screen links the transaction that landed");
});

test("switching between opted-in accounts cancels the original timer and releases the form", async (t) => {
  const { form, render, send } = await ready(t, { status: "ready", undoAccount: "alice" });
  const clear = t.mock.method(window, "clearInterval");
  await act(async () => form().onPress());
  assert.equal(form().label, "Sending in 3");
  await render({ status: "ready", undoAccount: "bob" });
  assert.equal(clear.mock.callCount(), 1);
  assert.equal(form().counting, false);
  assert.equal(send.mock.callCount(), 0);
  await act(async () => form().onPress());
  assert.equal(form().label, "Sending in 3");
  await act(async () => form().onUndo());
  assert.equal(send.mock.callCount(), 0);
});

test("a late opt-in and a failed settings read never start an immediate send", async (t) => {
  const { form, render, send } = await ready(t, { status: "pending" });
  assert.equal(form().off, true);
  await act(async () => form().onPress());
  const retry = t.mock.fn();
  await render({ status: "error", retry });
  await act(async () => form().onPress());
  assert.equal(retry.mock.callCount(), 1);
  await render({ status: "ready", undoAccount: "alice" });
  assert.equal(form().label, "Withdraw 2 SUI");
  await act(async () => form().onPress());
  assert.equal(form().label, "Sending in 3");
  assert.equal(send.mock.callCount(), 0);
});

test("leaving the page cancels an opted-in withdrawal", async (t) => {
  const { form, send } = await ready(t, { status: "ready", undoAccount: "alice" });
  await act(async () => form().onPress());
  assert.equal(form().counting, true);
  await act(async () => { window.dispatchEvent(new window.Event("pagehide")); });
  assert.equal(form().counting, false);
  assert.equal(send.mock.callCount(), 0);
});
