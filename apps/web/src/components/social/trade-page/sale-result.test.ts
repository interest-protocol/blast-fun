import assert from "node:assert/strict";
import { test } from "node:test";

import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";

import { saleOf } from "./use-sale-result.ts";

const COIN = `0x${"7".repeat(64)}::moon::MOON`;
const fill = (digest: string, profitUsd: string | null, more: Partial<SmartMoneyFill> = {}) => ({ digest, profitUsd, side: "sell", coin: COIN, amount: "5", ...more }) as SmartMoneyFill;

test("a sale made what its own transaction made, whatever else was sold at the same time", () => {
  const both = [fill("elsewhere", "50"), fill("here", "-10")];
  assert.deepEqual(saleOf(both, COIN, "here"), { made: -1_000n, sold: 5n }, "a loss is never told as another sale's profit");
  assert.deepEqual(saleOf(both, COIN, "elsewhere"), { made: 5_000n, sold: 5n });
});

test("a sale filled in parts is told whole, and rounded once", () => {
  assert.deepEqual(saleOf([fill("a", "112.5"), fill("a", "-2.254999"), fill("a", "9", { coin: `0x${"8".repeat(64)}::sun::SUN` })], COIN, "a"), { made: 11_025n, sold: 10n });
  assert.equal(saleOf([fill("a", "0.004"), fill("a", "0.004"), fill("a", "0.004")], COIN, "a")!.made, 1n, "three parts of a cent are a cent");
  assert.equal(saleOf([fill("a", "0.006"), fill("a", "-0.006")], COIN, "a")!.made, 0n);
  assert.equal(saleOf([fill("a", "1"), fill("a", "1", { amount: null })], COIN, "a")!.sold, null, "a part without an amount: how much was sold is not known");
});

test("a sale that is not listed yet, or whose cost is not known, made nothing that can be told", () => {
  assert.equal(saleOf([], COIN, "a"), null);
  assert.equal(saleOf([fill("b", "10")], COIN, "a"), null);
  assert.equal(saleOf([fill("a", "10"), fill("a", null)], COIN, "a"), null);
  assert.equal(saleOf([fill("a", "10", { side: "buy" })], COIN, "a"), null);
});
