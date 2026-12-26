import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { StyleNonceContext } from "../ui-libraries/style-nonce.tsx";
import { AmountFit } from "./AmountFit.tsx";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

test("empty and prefilled trade amounts have separate widths before hydration under production CSP", () => {
  const nonce = "amountTestNonce0123456789abcdef";
  const container = dom.document.createElement("div");
  container.innerHTML = renderToString(
    <StyleNonceContext value={nonce}>
      <AmountFit value=""><input aria-label="Amount to pay" /></AmountFit>
      <AmountFit value="1,234.56"><b>1,234.56</b></AmountFit>
    </StyleNonceContext>,
  );
  // Enforce production's style policy in this DOM fixture.
  for (const el of container.querySelectorAll("[style]")) el.removeAttribute("style");
  for (const sheet of container.querySelectorAll("style")) {
    if (sheet.nonce !== nonce) sheet.remove();
  }
  dom.document.body.append(container);
  try {
    const emWidth = (tag: string) => dom.window.getComputedStyle(container.querySelector(tag)!.parentElement!).getPropertyValue("--amount-em-width").trim();
    assert.equal(Number(emWidth("input")), 1);
    assert.ok(Number(emWidth("b")) > 4);
  } finally {
    container.remove();
  }
});

// Seen on a coin page opened from Home, 24 Dec 2026: "80,000,000" ran under the coin beside it.
test("an amount takes its own width where the browser refuses the page's style tag", async (t) => {
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const show = async (value: string) => {
    await act(async () => root.render(<AmountFit value={value}><b>{value}</b></AmountFit>));
    for (const sheet of container.querySelectorAll("style")) sheet.textContent = "";
    return dom.window.getComputedStyle(container.querySelector("b")!.parentElement!).getPropertyValue("--amount-em-width").trim();
  };
  assert.equal(await show(""), "1");
  assert.equal(await show("80,000,000"), "6.12");
  assert.equal(await show("8"), "1");
});
