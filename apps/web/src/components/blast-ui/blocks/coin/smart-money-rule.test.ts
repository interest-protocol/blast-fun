import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { smartMoneyRule } from "./smart-money-rule.ts";

describe("smartMoneyRule", () => {
  it("names the cutoff the read sent", () => {
    assert.deepEqual(smartMoneyRule({ basis: "realized", cutoff: 10 }), {
      short: "Top 10 by realized profit on Blast",
      long: "Top 10 by realized profit on Blast, in profit only.",
    });
    assert.equal(smartMoneyRule({ basis: "realized", cutoff: 25 }).short, "Top 25 by realized profit on Blast");
    assert.equal(smartMoneyRule({ basis: "net", cutoff: 25 }).short, "Top 25 by net realized profit on Blast");
  });

  it("reads a missing rule as net profit above zero", () => {
    const net = { short: "Profitable across Blast", long: "Net realized profit above zero across Blast." };
    assert.deepEqual(smartMoneyRule(), net);
    assert.deepEqual(smartMoneyRule(null), net);
    assert.deepEqual(smartMoneyRule({ basis: "net", cutoff: null }), net);
  });

  it("never prints a cutoff that is not a positive whole number", () => {
    for (const cutoff of [null, 0, -3, 2.5, Number.NaN]) {
      assert.deepEqual(smartMoneyRule({ basis: "realized", cutoff }), {
        short: "Profitable across Blast",
        long: "Realized profit above zero across Blast.",
      });
    }
  });
});
