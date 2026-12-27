import assert from "node:assert/strict";
import { test } from "node:test";

import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";

import { saleMade } from "./use-sale-result.ts";

const COIN = `0x${"7".repeat(64)}::moon::MOON`;
const sale = (digest: string, profitUsd: string | null, more: Partial<SmartMoneyFill> = {}) => ({ digest, profitUsd, side: "sell", coin: COIN, ...more }) as SmartMoneyFill;

test("a sale made what its own transaction made, whatever else was sold at the same time", () => {
  const both = [sale("elsewhere", "50"), sale("here", "-10")];
  assert.equal(saleMade(both, COIN, "here"), -1_000n, "a loss is never told as another sale's profit");
  assert.equal(saleMade(both, COIN, "elsewhere"), 5_000n);
});

test("a sale filled in parts is told whole, in cents", () => {
  assert.equal(saleMade([sale("a", "112.5"), sale("a", "-2.254999"), sale("a", "9", { coin: `0x${"8".repeat(64)}::sun::SUN` })], COIN, "a"), 11_025n);
});

test("a sale that is not listed yet, or whose cost is not known, made nothing that can be told", () => {
  assert.equal(saleMade([], COIN, "a"), null);
  assert.equal(saleMade([sale("b", "10")], COIN, "a"), null);
  assert.equal(saleMade([sale("a", "10"), sale("a", null)], COIN, "a"), null);
  assert.equal(saleMade([sale("a", "10", { side: "buy" })], COIN, "a"), null);
});
