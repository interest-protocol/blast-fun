import assert from "node:assert/strict";
import test from "node:test";

import { TOP10_NOTE, TOP10_SERVICES_NOTE, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { coinMarketFacts, rowFacts } from "./coin-market-facts.ts";

const facts = (topExcludesServices?: boolean) =>
  coinMarketFacts({ liquidity: "$11K", volume: "$4K", buyers: 3, holders: 7, top: 1_234, topExcludesServices, fdv: "$22K" });

test("the facts row's Top 10 states the service-wallet rule only when the read sends it", () => {
  const plain = facts().find((fact) => fact.label === "Top 10");
  assert.deepEqual(plain, { label: "Top 10", value: "12%" }, "no flag: today's label, its usual explanation from Fact");
  assert.equal(facts(false).some((fact) => fact.label === TOP10_SERVICES_WORD), false);
  const ruled = facts(true).find((fact) => fact.label === TOP10_SERVICES_WORD);
  assert.deepEqual(ruled, { label: "Top 10 excl. services", value: "12%", note: TOP10_SERVICES_NOTE });
  assert.notEqual(TOP10_SERVICES_NOTE, TOP10_NOTE);
});

/** On 2026-12-25 a phone's page came with four figures and got the other two when it woke, and Holders and Buyers changed places. */
test("the row has every figure from the server's first frame, in one order, and marks the two a desktop header shows", () => {
  const marked = (row: Parameters<typeof rowFacts>[0], inHeader: boolean) => rowFacts(row, inHeader).map((fact) => fact.label + (fact.inHeader ? " *" : ""));
  const labels = ["Liquidity", "24h volume", "Holders", "Buyers", "Top 10", "FDV"];
  assert.deepEqual(marked(facts(), false), labels, "a phone's first three are Liquidity, volume and holders");
  assert.deepEqual(marked(facts(), true), ["Liquidity", "24h volume *", "Holders *", "Buyers", "Top 10", "FDV"]);
  // A figure still on its way has its cell; one nobody counts has none, at any width.
  const cell = (label: string, value: string | null | undefined) => ({ label, value });
  for (const inHeader of [true, false]) {
    assert.equal(rowFacts([cell("24h volume", "$4K"), cell("Holders", undefined), cell("FDV", "$22K")], inHeader).length, 3);
    assert.equal(rowFacts([cell("24h volume", "$4K"), cell("Holders", null), cell("FDV", "$22K")], inHeader).length, 2);
  }
});
