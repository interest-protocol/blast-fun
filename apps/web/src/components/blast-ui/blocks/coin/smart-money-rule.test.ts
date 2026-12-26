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

  it("states the site's own rule when the read sent none, and net profit above zero for an uncapped net rule", () => {
    assert.deepEqual(smartMoneyRule(), {
      short: "Top 50 by net realized profit on Blast",
      long: "Top 50 by net realized profit on Blast, in profit only.",
    });
    assert.deepEqual(smartMoneyRule({ basis: "net", cutoff: null }), {
      short: "Top trader by net realized profit on Blast",
      long: "Top trader by net realized profit on Blast, in profit only.",
    });
  });

  it("never prints a cutoff that is not a positive whole number", () => {
    for (const cutoff of [null, 0, -3, 2.5, Number.NaN]) {
      assert.deepEqual(smartMoneyRule({ basis: "realized", cutoff }), {
        short: "Top trader by realized profit on Blast",
        long: "Top trader by realized profit on Blast, in profit only.",
      });
    }
  });
});
