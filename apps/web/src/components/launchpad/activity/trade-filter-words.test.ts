import assert from "node:assert/strict";
import test from "node:test";
import { CLEAR, normalized, type Filters } from "./inspection.ts";
import { activeFilters, parseExact, periodFilter } from "./trade-filter-words.ts";

const field = (values: Readonly<Record<string, string>>) => (name: string) => values[name] ?? "";

test("a filter that is on reads as itself, and taking each off leaves no filter", () => {
  const on: Filters = { ...CLEAR, period: "hour", minUsd: "100", maxUsd: "5000", minCap: "1000000" };
  assert.deepEqual(activeFilters(on).map(({ words }) => words), ["Last hour", "Dollars $100–$5000", "Market cap ≥ $1000000"]);
  assert.equal(normalized(activeFilters(on).reduce<Filters>((left, { clear }) => ({ ...left, ...clear }), on)), CLEAR);
  assert.deepEqual(activeFilters({ ...CLEAR, cohort: "whale", side: "buy" }), [], "a choice with its own button is not said twice");
});

test("today starts at the viewer's own midnight, and exact times replace a named one", () => {
  const today = periodFilter("today", new Date(2026, 11, 30, 15));
  assert.equal(today.since, new Date(2026, 11, 30).getTime());
  const next = parseExact(field({ since: "2026-12-29T10:00" }), { ...CLEAR, ...today });
  assert.ok(typeof next !== "string");
  assert.equal(next.period, undefined);
  assert.equal(next.since, new Date(2026, 11, 29, 10).getTime());
});

test("limits the wrong way round are said, not applied", () => {
  assert.equal(parseExact(field({ minUsd: "5", maxUsd: "2" }), CLEAR), "The smallest dollars is above the largest.");
  assert.equal(parseExact(field({ minTokens: "x" }), CLEAR), "Enter a number for coins.");
  assert.equal(parseExact(field({ since: "2026-12-30T10:00", until: "2026-12-29T10:00" }), CLEAR), "Choose an end after the start.");
});
