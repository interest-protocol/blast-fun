import assert from "node:assert/strict";
import test from "node:test";
import { balanceLabel } from "./launch-balance.ts";

test("balances keep dust distinct from zero and never round up across a unit boundary", () => {
  for (const [n, label] of [
    [0n, "0"], [1n, "<0.01"], [9_999_999n, "<0.01"], [10_000_000n, "0.01"],
    [999_999_999n, "0.99"], [4_263_884_140n, "4.26"], [140_100_000_000n, "140.1"],
    [999_999_999_999n, "999.99"], [1_000_000_000_000n, "1K"], [999_999_999_999_999n, "999K"],
    [1_234_567_891_234_567n, "1.23M"], [2n ** 64n - 1n, "18.44B"],
  ] as const) assert.equal(balanceLabel({ n, scale: 9 }), label);
  assert.equal(balanceLabel({ n: 2n ** 64n - 1n, scale: 6 }), "18.44T");
  assert.equal(balanceLabel({ n: 2n ** 64n - 1n, scale: 2 }), "184,467T");
});
