import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Popover, PopoverSurface } = await import("./Popover");

type PopupClass = string | ((state: { open: boolean }) => string);

/** Opens one popover inside the Blast UI root and returns its popup element. */
async function openPopup(t: TestContext, className: PopupClass) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(
    <Popover.Root open>
      <Popover.Trigger>Details</Popover.Trigger>
      <PopoverSurface popup={{ className, "data-probe": true }}>Body</PopoverSurface>
    </Popover.Root>,
  ));
  const popup = document.querySelector("[data-probe]");
  assert.ok(popup, "the popup renders");
  return popup;
}

test("a popover is the shared thick glass and keeps the caller's class", async (t) => {
  const popup = await openPopup(t, "sized");
  assert.ok(popup.classList.contains("k-glass-thick"));
  assert.ok(popup.classList.contains("sized"));
});

test("a popover whose class depends on its state is still the shared thick glass", async (t) => {
  const popup = await openPopup(t, (state) => (state.open ? "is-open" : "is-closed"));
  assert.ok(popup.classList.contains("k-glass-thick"));
  assert.ok(popup.classList.contains("is-open"), "the caller's function sees the popup state");
});
