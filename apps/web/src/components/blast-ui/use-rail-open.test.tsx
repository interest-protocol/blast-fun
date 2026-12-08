import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RAIL_HOVER_INTENT_MS, useRailOpen } = await import("./use-rail-open.ts");

function Rail() {
  return (
    <>
      <nav {...useRailOpen()}><a href="#home">Home</a><button type="button">Swap</button></nav>
      <button type="button">Page</button>
    </>
  );
}

/** React builds pointerenter and pointerleave from the `pointerout` of the element the pointer leaves. */
function move(from: Element, to: Element, pointerType = "mouse") {
  const event = new window.MouseEvent("pointerout", { bubbles: true, relatedTarget: to });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  from.dispatchEvent(event);
}


test("a resting mouse opens the rail after the intent delay, a sweep does not, and leaving closes it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail />));
  const nav = container.querySelector("nav")!;
  const page = container.querySelector("nav + button")!;

  await act(async () => move(page, nav));
  await act(async () => move(nav, page));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  assert.equal(nav.dataset.open, undefined, "a sweep across the edge does not flash it open");

  await act(async () => move(page, nav));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS - 1));
  assert.equal(nav.dataset.open, undefined, "not before the delay");
  await act(async () => t.mock.timers.tick(1));
  assert.equal(nav.dataset.open, "true");

  await act(async () => move(nav, page));
  assert.equal(nav.dataset.open, undefined);

  await act(async () => move(page, nav, "touch"));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  assert.equal(nav.dataset.open, undefined, "a touch never opens it");
});

test("Escape closes the open rail", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail />));
  const nav = container.querySelector("nav")!;
  const page = container.querySelector("nav + button")!;
  await act(async () => move(page, nav));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  assert.equal(nav.dataset.open, "true");
  await act(async () => nav.querySelector("a")!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  assert.equal(nav.dataset.open, undefined);
});
