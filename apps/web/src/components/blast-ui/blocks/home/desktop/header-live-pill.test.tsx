import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import type { DesktopBuy } from "./DesktopHeader.tsx";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopHeader } = await import("./DesktopHeader.tsx");

const buy = (id: string): DesktopBuy => ({ id, who: { name: "Mia" }, amount: "12 SUI", coin: { symbol: "MOON", name: "Moon" }, href: "/coin/moon" });

test("a trade pill that wrapped out of sight takes no focus, and a new trade never makes the page measure itself while it draws", async (t) => {
  let laidOut = () => {};
  let measured = 0;
  let wrapped = true;
  t.mock.property(globalThis, "ResizeObserver", class {
    constructor(answer: () => void) { laidOut = answer; }
    observe() {}
    disconnect() {}
  } as never);
  t.mock.getter(window.HTMLElement.prototype, "clientHeight", () => 36);
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
    measured += 1;
    return new window.DOMRect(0, wrapped && this.matches("[data-home-live-trade]") ? 40 : 0, 200, 36);
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const pill = () => host.querySelector<HTMLElement>("[data-home-live-trade]")!;

  await act(async () => root.render(<DesktopHeader account={null} buy={buy("one")} />));
  await act(async () => root.render(<DesktopHeader account={null} buy={buy("two")} />));
  assert.equal(measured, 0);
  laidOut();
  assert.equal(pill().inert, true);
  wrapped = false;
  laidOut();
  assert.equal(pill().inert, false);
});
