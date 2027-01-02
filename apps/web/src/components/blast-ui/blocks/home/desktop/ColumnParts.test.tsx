import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ColumnParts, type ColumnPartsProps } from "./ColumnParts.tsx";

const words = (props: Pick<ColumnPartsProps, "column" | "own" | "window">) =>
  [...renderToStaticMarkup(<ColumnParts hidden={[]} onHidden={() => {}} {...props} />).matchAll(/<button[^>]*>(?:<[^>]+>)*([^<]+)/g)].map(([, word]) => word);

// Fails if the choices say "Market cap" where the rows say what the coins are worth to the reader.
test("a list's choices are called what its rows show", () => {
  const has = (props: Parameters<typeof words>[0], ...expected: string[]) => {
    const said = words(props).filter((word) => ["Market cap", "Worth", "Gain", "24h change", "1h change"].includes(word!));
    assert.deepEqual(said.toSorted(), expected.toSorted());
  };
  has({ column: "new" }, "Market cap", "24h change");
  has({ column: "new", own: "gain" }, "Worth", "Gain");
  has({ column: "movers", own: "move" }, "Worth", "24h change");
  has({ column: "positions" }, "Worth", "Gain");
  has({ column: "trending", window: "1h" }, "Market cap", "1h change");
});
