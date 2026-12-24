import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { IconButton } = await import("./IconButton.tsx");
const { KitButton } = await import("./KitButton.tsx");
const { MainAction } = await import("./MainAction.tsx");
const { QuickBuy } = await import("./QuickBuy.tsx");
const { Pager } = await import("../Pager.tsx");
const { ToastBody } = await import("../Toasts.tsx");

/** The browser makes a click of every keydown it may, repeats too. */
test("a held Enter presses once, on every button but a stepper", async (t) => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const buttons = {
    "a one-tap buy": <QuickBuy amount="2" coin="SUI" form="desktop" label="Buy" onClick={() => {}} signs />,
    "a sale": <KitButton>Sell</KitButton>,
    "a form's main button": <MainAction onPress={() => {}} verb="Buy" />,
    "a message's button": <ToastBody id="1" options={{ tone: "error", action: { label: "Try again", onClick: () => {} } }} title="Not bought" />,
    "a stepper": <IconButton aria-label="More" steps>+</IconButton>,
    "a pager's arrow": <Pager onPage={() => {}} page={5} pages={9} what="holdings" />,
  };
  for (const [name, button] of Object.entries(buttons)) {
    await act(async () => root.render(button));
    const clicks = (repeat: boolean, key = "Enter") => {
      const event = new window.KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
      container.querySelector("button")!.dispatchEvent(event);
      return !event.defaultPrevented;
    };
    assert.deepEqual([clicks(false), clicks(true), clicks(true, "Tab")], [true, name === "a stepper" || name === "a pager's arrow", true], name);
  }
});
