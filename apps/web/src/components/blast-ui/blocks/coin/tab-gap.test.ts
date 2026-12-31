import assert from "node:assert/strict";
import test from "node:test";
import { cutGap, type TabWidth } from "./tab-gap.ts";

/** How much of the tab at the edge shows, or null where the edge falls between two. */
function cut(tabs: readonly TabWidth[], edge: number) {
  const gap = cutGap(tabs, edge);
  let start = 0;
  for (const { whole, name } of tabs) {
    if (start < edge && start + whole > edge) return (edge - start) / name;
    start += whole + gap;
  }
  return null;
}
/** Trades, Top traders, Holders, Theses, Vestings, Dev, You: with the room for a number, and the name alone. */
const COIN = [[52, 52], [87, 87], [102, 59], [78, 55], [91, 67], [44, 30], [44, 28]].map(([whole, name]) => ({ whole: whole!, name: name! }));

// Fails if a phone's row of tabs can end between two names, which reads as all there is.
test("the edge of a phone cuts through a tab's name, so the row says that it goes on", () => {
  for (let edge = 308; edge <= 418; edge++) {
    const shown = cut(COIN, edge);
    assert.ok(shown !== null && shown >= .25 && shown <= .8, `${edge}: ${shown}`);
  }
});

test("tabs that all fit keep their usual room", () => {
  assert.equal(cutGap(COIN, 900), 24);
  assert.equal(cutGap([], 300), 24);
});
