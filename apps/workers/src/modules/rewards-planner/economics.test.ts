import assert from "node:assert/strict";
import test from "node:test";
import { minimumWeight, gasReserveFits, DAY_MS } from "./economics.ts";

test("the $10 holder threshold is inclusive and rounds fractional weights up", () => {
  const floor = minimumWeight({ numerator: 1n, denominator: 100n }, 10);
  assert.equal(999n * DAY_MS >= floor, false);
  assert.equal(1_000n * DAY_MS >= floor, true);
  assert.equal(1_001n * DAY_MS >= floor, true);
  assert.equal(minimumWeight({ numerator: 7n, denominator: 3n }, 10), 370_285_715n);
  assert.throws(() => minimumWeight({ numerator: 0n, denominator: 1n }, 10), /unavailable/);
});
test("gas reserve is at most a tenth of allocated holder Quote", () => {
  assert.equal(gasReserveFits(100n,1000n),true); assert.equal(gasReserveFits(101n,1000n),false);
  assert.equal(gasReserveFits(0n,0n),true); assert.equal(gasReserveFits(1n,0n),false);
});
