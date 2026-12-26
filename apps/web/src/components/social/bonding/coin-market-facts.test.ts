import assert from "node:assert/strict";
import test from "node:test";

import { TOP10_NOTE, TOP10_SERVICES_NOTE, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { coinMarketFacts, rowFacts } from "./coin-market-facts.ts";

const facts = (topExcludesServices?: boolean) =>
  coinMarketFacts({ liquidity: "$11K", volume: "$4K", buyers: 3, holders: 7, top: 1_234, topExcludesServices, fdv: "$22K", holdersFirst: false });

test("the facts row's Top 10 states the service-wallet rule only when the read sends it", () => {
  const plain = facts().find((fact) => fact.label === "Top 10");
  assert.deepEqual(plain, { label: "Top 10", value: "12%" }, "no flag: today's label, its usual explanation from Fact");
  assert.equal(facts(false).some((fact) => fact.label === TOP10_SERVICES_WORD), false);
  const ruled = facts(true).find((fact) => fact.label === TOP10_SERVICES_WORD);
  assert.deepEqual(ruled, { label: "Top 10 excl. services", value: "12%", note: TOP10_SERVICES_NOTE });
  assert.notEqual(TOP10_SERVICES_NOTE, TOP10_NOTE);
});

/** On 2026-12-24 a phone kept room for three cells where two or fewer came down from the header, and the page jumped when it woke. */
test("the row keeps room for exactly the cells a desktop header took from it", () => {
  const cell = (label: string, value: string | null | undefined) => ({ label, value });
  const labels = (facts: Parameters<typeof rowFacts>[0], inHeader: boolean) => {
    const { cells, moved } = rowFacts(facts, inHeader);
    return [cells.map(({ label }) => label).join(", "), moved];
  };
  const full = [cell("Liquidity", "$11K"), cell("24h volume", "$4K"), cell("Holders", undefined), cell("FDV", "$22K")];
  assert.deepEqual(labels(full, true), ["Liquidity, FDV", 2], "a figure still on its way has a cell too");
  assert.deepEqual(labels(full, false), ["Liquidity, 24h volume, Holders, FDV", undefined]);
  // A listed coin whose holders nobody counts has no such cell to come down.
  assert.deepEqual(labels([cell("24h volume", "$4K"), cell("Holders", null), cell("FDV", "$22K")], true), ["FDV", 1]);
});
