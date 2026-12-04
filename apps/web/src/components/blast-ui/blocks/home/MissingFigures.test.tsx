import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopCoinRow } = await import("./desktop/DesktopCoinRow.tsx");
const { NEW_GRID } = await import("./desktop/example-coins.ts");

/**
 * No money cell is ever left blank. A blank reads as zero, and on a launchpad "nobody has traded
 * this" and "it did not move" are different facts that must not look the same — nor may either be
 * confused with a coin too young to have a 24-hour figure at all, which is not an absence but a
 * wait. Each missing figure draws the dash with its reason, or the word its reason has.
 */
async function row(coin: Parameters<typeof DesktopCoinRow>[0]["coin"]) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<DesktopCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const end = container.querySelector(".lr-end")!;
  const result = {
    text: (end.textContent ?? "").replace(/\s+/g, " ").trim(),
    notes: [...end.querySelectorAll("[title]")].map((node) => node.getAttribute("title")),
    cells: end.childElementCount,
  };
  await act(async () => root.unmount());
  container.remove();
  return result;
}

const priced = NEW_GRID[0]!;
const bare = { ...priced, marketCap: null, change: null, priceUsd: null };

test("a coin with no figures still fills every money cell, and says why each is missing", async () => {
  const full = await row(priced);
  const empty = await row({ ...bare, young: false });
  assert.equal(empty.cells, full.cells, "the column keeps its shape, so rows stay aligned");
  assert.ok(empty.text.includes("—"), `nothing is left blank, got "${empty.text}"`);
  assert.deepEqual(empty.notes, ["No market cap read for Paper Moon yet", "No trades in the last 24 hours"]);
});

test("a coin too young for a 24-hour figure says New, not that nobody traded it", async () => {
  const young = await row({ ...bare, young: true });
  const old = await row({ ...bare, young: false });
  assert.ok(young.text.includes("New"), `a young coin reads New, got "${young.text}"`);
  assert.ok(!old.text.includes("New"), `an older one does not, got "${old.text}"`);
  assert.notDeepEqual(young.notes, old.notes, "and the two absences give different reasons");
});
