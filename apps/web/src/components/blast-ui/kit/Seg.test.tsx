import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { SegTabs } from "./Seg.tsx";

/**
 * Home's tab keys float below the tabs: at rest they take no room, and the tab still names its key
 * to assistive tech. Every other tab strip keeps its key inline.
 */
test("a tab key placed below floats (kt-b dn); the default stays inline; the tab still names its key", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  for (const placement of ["below", undefined] as const) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(
      <SegTabs aria-label="Lists" hotkeyPlacement={placement} items={[{ value: "a", label: "A", hotkey: "Q" }]} onValueChange={() => {}} value="a" />,
    ));
    const chip = host.querySelector(".k-key")!;
    assert.equal(chip.getAttribute("aria-hidden"), "true", "the chip is drawn, not read");
    assert.equal(chip.classList.contains("kt-b"), placement === "below", `${placement ?? "inline"}: floats only below`);
    assert.equal(chip.classList.contains("dn"), placement === "below", `${placement ?? "inline"}: opens downward only below`);
    assert.equal(host.querySelector('[role="tab"]')!.getAttribute("aria-keyshortcuts"), "Q");
    await act(async () => root.unmount());
    host.remove();
  }
});
