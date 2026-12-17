import assert from "node:assert/strict";
import test from "node:test";

import { sellBurnNote } from "./sell-burn-note.ts";

test("the sell burn note names the rule, and the amount set aside only when known", () => {
  assert.equal(sellBurnNote({ rate: "10%", symbol: "KAMI", burned: null }), "Curve sells burn 10% of the $KAMI sold, after fees.");
  assert.match(sellBurnNote({ rate: "10%", symbol: "KAMI", burned: "1.25M KAMI" }), /fees\. 1\.25M KAMI set aside so far, burned at graduation\.$/);
});
