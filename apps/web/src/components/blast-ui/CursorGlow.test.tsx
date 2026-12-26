import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CursorGlow } = await import("./CursorGlow.tsx");
const { setDevicePref } = await import("./device-prefs.ts");
const { focusModal } = await import("../ui-libraries/modal-focus.ts");

const MOUSE = "(hover: hover) and (pointer: fine)";
const REDUCED = "(prefers-reduced-motion: reduce)";

async function page(t: test.TestContext, matching: readonly string[], wanted = true) {
  setDevicePref("cursorGlow", wanted);
  t.mock.method(window, "matchMedia", (query: string) => ({ matches: matching.includes(query), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  const root = document.createElement("div");
  root.setAttribute("data-blast-ui", "");
  document.body.append(root);
  const app = createRoot(root);
  t.after(async () => { await act(async () => app.unmount()); root.remove(); });
  await act(async () => app.render(<CursorGlow />));
  return root.firstElementChild as HTMLElement | null;
}

function move(x: number, y: number, pointerType = "mouse") {
  const event = new window.MouseEvent("pointermove", { clientX: x, clientY: y, bubbles: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  window.dispatchEvent(event);
}

test("the light starts under the mouse, trails it, and goes out when the mouse leaves", async (t) => {
  const light = (await page(t, [MOUSE]))!;
  assert.equal(light.getAttribute("aria-hidden"), "true");
  move(5, 5, "touch");
  assert.equal(light.hasAttribute("data-on"), false, "a finger has no light");
  move(40, 50);
  assert.equal(light.hasAttribute("data-on"), true);
  assert.equal(light.style.transform, "translate(40px, 50px)");
  assert.equal(light.style.transitionProperty, "opacity", "it does not fly in from the corner");
  move(60, 50);
  assert.equal(light.style.transform, "translate(60px, 50px)");
  assert.equal(light.style.transitionProperty, "", "from then on it trails");
  for (const [target, leaving] of [[document.documentElement, "pointerleave"], [window, "blur"], [document, "visibilitychange"]] as const) {
    move(60, 50);
    assert.equal(light.hasAttribute("data-on"), true);
    target.dispatchEvent(new window.Event(leaving));
    assert.equal(light.hasAttribute("data-on"), false, leaving);
  }
  const dialog = document.createElement("div");
  light.after(dialog);
  const close = focusModal(dialog)!;
  assert.equal(light.hasAttribute("data-modal-background"), false, "over a dialog it still trails the mouse");
  close();
});

test("a phone and a visitor who asked for less motion get no light", async (t) => {
  assert.equal(await page(t, []), null);
  assert.equal(await page(t, [MOUSE, REDUCED]), null);
});

test("the light is off until the visitor turns it on in Settings, and then nothing of it runs", async (t) => {
  const heard = t.mock.method(window, "addEventListener");
  assert.equal(await page(t, [MOUSE], false), null);
  assert.ok(heard.mock.calls.every(({ arguments: [type] }) => type !== "pointermove"));
  await act(async () => setDevicePref("cursorGlow", true));
  assert.ok(document.querySelector("[data-cursor-glow]"));
});
