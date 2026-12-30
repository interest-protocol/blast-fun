import test from "node:test";
import assert from "node:assert/strict";
import { matchesFill, type Fill } from "./inspection.ts";

const address = "0x" + "1".repeat(64);
const filters = { address, cohort: "all" as const, side: "both" as const };
const rows: Fill[] = ["1.30", "0.27", "0.56", "0.70", "1.24", "0.20", "1.29"].map((usd, i) => ({
  id: String(i), timestampMs: 100 + i, address, side: i === 0 || i === 4 ? "sell" : "buy", usd, atoms: "100", decimals: 2,
}));
const anyone = { mine: new Set<string>(), following: new Set<string>(), dev: null };
test("inspection includes small buys and matches the entire address", () => {
  assert.equal(rows.filter(row => matchesFill(row, filters, anyone)).length, 7);
  assert.equal(rows.filter(row => matchesFill(row, { ...filters, minUsd: "1" }, anyone)).length, 3);
  assert.equal(matchesFill({ ...rows[0]!, address: address.replace("111", "112") }, filters, anyone), false);
  assert.equal(matchesFill(rows[0]!, { ...filters, minCap: "1" }, anyone), false);
  assert.equal(matchesFill(rows[0]!, { ...filters, minTokens: "1", maxTokens: "1", since: 101 }, anyone), false);
  assert.equal(matchesFill(rows[0]!, { ...filters, address: "", cohort: "mine" }, { ...anyone, mine: new Set([address]) }), true);
});
