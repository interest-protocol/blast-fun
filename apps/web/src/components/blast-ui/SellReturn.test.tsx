import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SellReturn } from "./SellReturn.tsx";
import { sellReturnLabel } from "./sell-return.ts";

test("sell returns use integer quote atoms and never round through break-even or a milestone", () => {
  for (const [costAtoms, proceedsAtoms, expected] of [
    ["10", "30", "3×"],
    ["10", "18", "1.8×"],
    ["10", "7", "−30%"],
    ["100", "100", "1×"],
    ["100", "0", "−100%"],
    ["1000", "1", "−99.9%"],
    ["9007199254740993", "9007199254740992", "−<0.1%"],
    ["9007199254740992", "9007199254740993", "+<1%"],
    ["9007199254740993", "18014398509481985", "1.99×"],
    ["100", "99999", "999.9×"],
    ["100", "100000", "≥1K×"],
  ] as const) {
    const value = { costAtoms, proceedsAtoms };
    assert.equal(sellReturnLabel(value), expected);
    assert.ok(expected.length <= 6);
    const html = renderToStaticMarkup(<SellReturn value={value} />);
    assert.match(html, /Return on tokens sold/);
    assert.ok(html.includes(expected.replace("<", "&lt;")));
  }
});

test("no sell result or no basis leaves no badge", () => {
  for (const value of [undefined, null, { costAtoms: "0", proceedsAtoms: "10" }]) {
    assert.equal(renderToStaticMarkup(<SellReturn value={value} />), "");
  }
});
