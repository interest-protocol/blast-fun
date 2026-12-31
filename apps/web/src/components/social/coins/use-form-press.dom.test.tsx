import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, testEvent } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { pressOnPage, useFormPress } = await import("./use-form-press.ts");

// Astra, 2026-12-31: a withdrawal stayed armed when its wallet dropped out or its page was hidden.
test("a press ends when its form closes or its wallet is gone or another, and a form without a wallet has none", async (t) => {
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  let pressOf!: () => AbortSignal;
  function Form({ shown, wallet }: Readonly<{ shown: boolean; wallet: string | null }>) {
    pressOf = useFormPress(shown, wallet);
    return null;
  }
  const show = (shown: boolean, wallet: string | null) => act(async () => root.render(<Form shown={shown} wallet={wallet} />));
  for (const [ends, shown, wallet] of [["closed", false, "a"], ["another wallet", true, "b"], ["no wallet", true, null]] as const) {
    await show(true, "a");
    const press = pressOf();
    await show(true, "a");
    assert.equal(press.aborted, false, "drawing it again ends nothing");
    await show(shown, wallet);
    assert.equal(press.aborted, true, ends);
    assert.equal(pressOf().aborted, wallet !== "b", `a press after: ${ends}`);
  }
});

test("a press of the Blast wallet on a page that is already hidden has ended before anything is waited for", (t) => {
  t.mock.getter(document, "hidden", () => true);
  const form = new AbortController();
  assert.deepEqual(["privy", "wallet"].map((signer) => pressOnPage(form.signal, signer).aborted), [true, false]);
  form.abort();
});

test("hiding the page ends a press of the Blast wallet, not of a wallet that may hide it to ask, and leaving it ends both", () => {
  const listeners = () => document.listeners.count() + window.listeners.count();
  const before = listeners();
  for (const [signer, hidden] of [["privy", true], ["wallet", false]] as const) {
    const form = new AbortController();
    const [hides, leaves, closes] = [1, 2, 3].map(() => pressOnPage(form.signal, signer)) as [AbortSignal, AbortSignal, AbortSignal];
    document.dispatchEvent(testEvent("visibilitychange"));
    assert.equal(hides.aborted, hidden, `${signer} hidden`);
    window.dispatchEvent(testEvent("pagehide"));
    assert.equal(leaves.aborted, true, `${signer} left`);
    const next = pressOnPage(form.signal, signer);
    assert.equal(next.aborted, false);
    form.abort();
    assert.deepEqual([next.aborted, closes.aborted], [true, true]);
  }
  assert.equal(listeners(), before, "it leaves nothing behind");
});
