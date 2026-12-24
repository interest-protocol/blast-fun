import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { KitDialog } = await import("./KitDialog.tsx");
const { KitPopover, KitPopoverPopup, KitPopoverTrigger } = await import("./KitPopover.tsx");
const { KitScreenPopup } = await import("./KitScreenPopup.tsx");
const { KitSheet, KitSheetPopup } = await import("./KitSheet.tsx");

/** A dialog over the whole window covers the layer popovers stand on: on 2026-12-24 the board's settings opened behind it, and its sheet dimmed nothing. */
test("what a whole-window dialog opens stands in it, and a sheet dims it", async (t) => {
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  await act(async () => root.render(
    <KitDialog defaultOpen><KitScreenPopup aria-label="Board">
      <KitPopover defaultOpen><KitPopoverTrigger>Amount</KitPopoverTrigger><KitPopoverPopup aria-label="Settings">2 SUI</KitPopoverPopup></KitPopover>
      <KitSheet defaultOpen><KitSheetPopup aria-label="Amounts">2 SUI</KitSheetPopup></KitSheet>
    </KitScreenPopup></KitDialog>,
  ));
  const board = document.querySelector('[aria-label="Board"]')!;
  assert.ok(board.querySelector('[aria-label="Settings"]'), "the popover is in the dialog");
  assert.ok(board.querySelector('[aria-label="Amounts"]'), "the sheet is in the dialog");
  assert.equal(board.querySelectorAll(".k-scrim").length, 1, "the sheet has its scrim");
});
