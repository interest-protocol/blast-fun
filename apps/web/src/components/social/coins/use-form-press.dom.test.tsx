import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useFormPress } = await import("./use-form-press.ts");

// Astra, 2026-12-31: a withdrawal stayed armed when its wallet dropped out.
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
