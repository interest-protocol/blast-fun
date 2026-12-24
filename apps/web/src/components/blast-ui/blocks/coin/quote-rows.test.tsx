import assert from "node:assert/strict";
import test from "node:test";

import { OwnAmount } from "../../use-shell-prefs.ts";
import { quoteRows, type QuoteFacts } from "./quote-rows.tsx";

const facts: QuoteFacts = { minimum: { text: "19 JOEY", exact: "19.004 JOEY" }, blastFee: "0.3%", network: "Paid by Blast", rate: null, impact: null, slippage: "0.5%", route: null };

test("terms that turn against the trader are read out, and nothing is while they hold", () => {
  assert.equal(quoteRows({ facts }).said, "");
  assert.equal(quoteRows({ facts: { ...facts, impact: { value: "12%", tone: "down" } }, priceChanged: true, warnings: [{ label: "Low payout", value: "≈ 52% less than paid", tone: "down" }] }).said,
    "Price changed. You get at least 19 JOEY. Price impact: 12%. Low payout: ≈ 52% less than paid");
});

test("a network fee the wallet cannot pay is two rows, so both figures fit", () => {
  const { facts: rows, said } = quoteRows({ facts: { ...facts, network: "Needs 1,000 SUI", networkHeld: "412.38 SUI" } });
  assert.deepEqual(rows.slice(2), [{ label: "Network fee", value: "Needs 1,000 SUI", tone: "down" }, { label: "SUI you have", value: <OwnAmount text="412.38 SUI" />, tone: "down" }]);
  assert.equal(said, "Network fee: Needs 1,000 SUI");
});
