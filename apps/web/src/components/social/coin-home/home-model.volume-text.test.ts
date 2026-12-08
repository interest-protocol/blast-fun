import assert from "node:assert/strict";
import test from "node:test";

import { volumeFigure } from "./home-model.ts";

test("Home volume drops the trailing + of a partly priced total and keeps \"partial\" in its label", () => {
  const partial = volumeFigure("1h", { usd: "5849.2", usd_complete: false });
  assert.equal(partial.text, "$5.8K", "on a row, $5.8K+ reads as a typo");
  assert.match(partial.label, /partial/, "the tooltip and the spoken row still say so");
  const whole = volumeFigure("1h", { usd: "5849.2", usd_complete: true });
  assert.doesNotMatch(whole.label, /partial/);
});
