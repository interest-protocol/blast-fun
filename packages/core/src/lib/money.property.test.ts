import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";

import { minimumOut } from "./bps.ts";
import {
  amtExact,
  compareExact,
  exactDecimal,
  multiplyExact,
  numShortExact,
  qtyExact,
  shortFloorExact,
  shortQtyExact,
  type Exact,
} from "./exact-amount.ts";

/**
 * Rules the slippage floor and the amount formats keep for every input, not only the listed cases.
 * The seed is fixed and a slow machine is not a failure, so a run never fails by chance. To search further:
 * `PBT_SEED=<n> PBT_MAX_RUNS=100000`. A failure prints its smallest input and a replay command.
 */
const options = { seed: 1, maxRuns: 1_000, suppressHealthChecks: ["TooSlow"] } as const;

const UNITS: Readonly<Record<string, bigint>> = { K: 1_000n, M: 1_000_000n, B: 1_000_000_000n, T: 1_000_000_000_000n };

/** The amount a reader takes from the text: `1.24M` is 1,240,000. A thousand K must read as 1M, a thousand M as 1B, a thousand B as 1T. */
function readBack(text: string): Exact {
  const unit = UNITS[text.slice(-1)];
  const decimal = exactDecimal((unit ? text.slice(0, -1) : text).replaceAll(",", ""));
  assert.ok(decimal, `${text} is not an amount`);
  assert.ok(!/[KMB]$/.test(text) || compareExact(decimal, { n: 1_000n, scale: 0 }) < 0, `${text} belongs in the next unit`);
  return unit ? multiplyExact(decimal, { n: unit, scale: 0 }) : decimal;
}

const digits = (minLength: number, maxLength: number) => gen.stringOf(gen.constantFrom("0", "1", "4", "5", "9"), { minLength, maxLength });
// A run of nines sits just below the next unit, where a carry can go wrong; plain digits rarely land there.
const nines = gen.tuple(gen.int({ min: 1, max: 9 }), digits(1, 4)).map(([count, tail]) => "9".repeat(count) + tail);
const atoms = gen.oneOf(digits(1, 14), nines).map(BigInt);
const amount = gen.tuple(atoms, gen.int({ min: 0, max: 6 })).map(([n, scale]): Exact => ({ n, scale }));

// Fails if the floor a trade signs allows more loss than the tolerance, or is one atom stricter than it.
propTest("minimumOut is the smallest whole amount within the tolerance", options, property(
  atoms,
  gen.int({ min: 0, max: 9_999 }),
  (expected, bps) => {
    const kept = expected * (10_000n - BigInt(bps));
    const floor = minimumOut(expected, BigInt(bps));
    assert.ok(floor * 10_000n >= kept, `${floor} is below the tolerance`);
    assert.ok((floor - 1n) * 10_000n < kept, `${floor} is stricter than the tolerance`);
  },
));

// Fails if a floored figure reads higher than the amount, so a raise looks reached before it is.
function neverOverstates(name: string, format: (value: Exact) => string) {
  propTest(`${name} never reads above the amount`, options, property(amount, (value) => {
    assert.ok(compareExact(readBack(format(value)), value) <= 0, format(value));
  }));
}

neverOverstates("shortFloorExact", shortFloorExact);
neverOverstates("qtyExact with floor", (value) => qtyExact(value, "floor"));

// Fails if a smaller amount reads as more than a larger one, as a wrong unit or rounding down after a carry does.
function keepsOrder(name: string, format: (value: Exact) => string) {
  propTest(`${name} never reads a smaller amount as more`, options, property(amount, amount, (a, b) => {
    const [low, high] = compareExact(a, b) <= 0 ? [a, b] : [b, a];
    assert.ok(compareExact(readBack(format(low)), readBack(format(high))) <= 0, `${format(low)} > ${format(high)}`);
  }));
}

keepsOrder("shortFloorExact", shortFloorExact);
keepsOrder("qtyExact", qtyExact);
keepsOrder("numShortExact", numShortExact);
keepsOrder("shortQtyExact", shortQtyExact);
keepsOrder("amtExact", amtExact);
