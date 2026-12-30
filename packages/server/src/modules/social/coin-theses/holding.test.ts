import assert from "node:assert/strict";
import test from "node:test";

import { thesisHoldingOf } from "./holding.ts";
import { untouched } from "./position.ts";

const evidence = untouched({ balance_atoms: "5000" });
const holds = { state: "holds" } as const;
const profits = new Map([["0xa", { boughtUsd: "100.00", profitUsd: "-12.5" }], ["0xb", { boughtUsd: "300", profitUsd: "52.505" }], ["0xc", { boughtUsd: null, profitUsd: null }]]);

test("an author's wallets add up: what they paid, what they made, and what is left", () => {
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa", "0xb"], profits), { balance_atoms: "5000", profit_usd: "40.01", profit_bps: 1_000 });
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa", "0xnever"], profits), { balance_atoms: "5000", profit_usd: "-12.50", profit_bps: -1_250 });
});

test("a profit that is not known for one wallet is not said for the author", () => {
  const unknown = { balance_atoms: "5000", profit_usd: null, profit_bps: null };
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa", "0xc"], profits), unknown);
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa"], null), unknown);
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xnever"], profits), unknown);
});

// Fails if a list tells the size or the profit of somebody who keeps their position private.
test("without a position that is shown there is nothing else either", () => {
  assert.equal(thesisHoldingOf(null, evidence, ["0xa"], profits), null);
  assert.equal(thesisHoldingOf(holds, undefined, ["0xa"], profits), null);
});
