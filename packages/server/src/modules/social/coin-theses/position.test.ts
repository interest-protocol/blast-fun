import assert from "node:assert/strict";
import test from "node:test";

import { thesisPositionOf, untouched, type PositionEvidence } from "./position.ts";

const stamp = { balance_atoms: "1000", eligibility: "holds" } as const;
const word = (now: Partial<PositionEvidence>, from: Parameters<typeof thesisPositionOf>[0] = stamp) => {
  const position = thesisPositionOf(from, { ...untouched(from), ...now });
  return position && [position.state, position.pct].filter((part) => part !== undefined).join(" ");
};

test("the balance says how much is gone; only a known sale is sold and only a known send is moved", () => {
  for (const [now, expected] of [
    [{}, "holds"],
    [{ held: "951", sold: "49" }, "holds"],
    [{ held: "200", sold: "800" }, "sold_part 80"],
    [{ held: "0", sold: "1000" }, "sold"],
    [{ held: "5", sold: "995" }, "sold"],
    [{ held: "0", sent: "1000" }, "moved"],
    [{ held: "0" }, "left"],
    [{ held: "300" }, "holds"],
    [{ held: "300", sent: "700" }, "holds"],
    [{ held: "0", sold: "400", sent: "600" }, "sold_part 40"],
    [{ held: "3000", bought: "2000" }, "added 200"],
    // Received from somebody, not bought.
    [{ held: "3000" }, "holds"],
    // Sold and bought back: they hold what they wrote about.
    [{ held: "1000", sold: "1000", bought: "1000" }, "holds"],
    // The buy the post was written after reached the index late: it is part of the position, not an addition.
    [{ held: "3000", early: "2000" }, "holds"],
    [{ held: "0", early: "2000", sold: "3000" }, "sold"],
    [{ ready: false, held: "0", sold: "1000" }, null],
  ] as const) assert.equal(word(now), expected, JSON.stringify(now));
  const past = { balance_atoms: "0", eligibility: "traded" } as const;
  assert.deepEqual([word({}, past), word({ held: "5" }, past), word({}, { balance_atoms: "0", eligibility: null })], ["left", "holds", null]);
});
