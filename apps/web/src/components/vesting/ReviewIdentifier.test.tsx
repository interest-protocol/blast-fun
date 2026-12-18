import assert from "node:assert/strict";
import { test } from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReviewIdentifier } = await import("#web/components/blast-ui/blocks/vesting/ReviewIdentifier.tsx");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");

test("each role copies its full value in one press, without submitting; nothing reveals first", async (t) => {
  const container = document.createElement("form");
  document.body.append(container);
  const root = createRoot(container);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  const writes: string[] = [];
  const toasts: [string, string | undefined][] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { writes.push(value); } } });
  let submits = 0;
  container.onsubmit = (event) => { event.preventDefault(); submits++; };
  const roles = { "Recipient wallet": "recipient address", "Refund wallet": "refund address", "Who can cancel": "cancellation authority address", "Coin type": "coin type" };
  for (const [label, role] of Object.entries(roles)) {
    const value = `0x${"a".repeat(64)}${label === "Coin type" ? "::module::CompleteStruct" : ""}`;
    await act(async () => root.render(
      <ToastRoute show={(title, options) => toasts.push([title, options?.sub])}>
        <ReviewIdentifier key={label} label={label} value={value} coinType={label === "Coin type"} />
      </ToastRoute>,
    ));
    assert.equal(container.querySelector("[aria-expanded]"), null);
    const buttons = container.querySelectorAll<HTMLButtonElement>("button");
    assert.equal(buttons.length, 1);
    const [button] = buttons;
    assert.equal(button.type, "button");
    assert.equal(button.getAttribute("aria-label"), `Copy full ${role}: ${value}`);
    assert.equal(button.textContent, label === "Coin type" ? "0xaaaaaaaa…::module::CompleteStruct" : "0xaaaaaa…aaaaaa");
    assert.equal(container.querySelector("[data-coin-type]") !== null, label === "Coin type");
    await act(async () => button.click());
    assert.equal(writes.at(-1), value);
    assert.deepEqual(toasts.at(-1), [`Copied ${role}`, value]);
  }
  assert.equal(submits, 0);
});
