import assert from "node:assert/strict";
import test from "node:test";

import { sellBurnNote } from "./SellBurnTag.tsx";

test("the sell burn note names the rule, and the amount only when known", () => {
  assert.equal(sellBurnNote({ rate: "10%", symbol: "KAMI", burned: null }), "Curve sells burn 10% of the $KAMI sold, after fees, until graduation.");
  assert.match(sellBurnNote({ rate: "10%", symbol: "KAMI", burned: "1.25M KAMI" }), /graduation\. 1\.25M KAMI burned so far\.$/);
});
