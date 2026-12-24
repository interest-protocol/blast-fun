import assert from "node:assert/strict";
import test from "node:test";

import { holderFigures } from "./thesis-stamp.ts";

test("a holder's position reads in the stamp's columns", () => {
  assert.deepEqual(holderFigures({ share_bps: 8, value_usd: "14.30", balance: "1" }), { share: "0.08%", value: "$14", muted: false });
  assert.deepEqual(holderFigures({ share_bps: 0, value_usd: "0.00", balance: "1" }), { share: "<0.01%", value: "<$0.01", muted: true });
  assert.deepEqual(holderFigures({ share_bps: null, value_usd: null, balance: "1" }), { share: null, value: null, muted: false });
});
