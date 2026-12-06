import assert from "node:assert/strict";
import test from "node:test";

import { compactNumber } from "../dollar-text.ts";
import { ANY, chipOptions, LANE_FILTERS, TRENDING_SORT, type LaneFilterGroup } from "./home-filters.ts";

function row(lane: keyof typeof LANE_FILTERS, key: string): LaneFilterGroup {
  return LANE_FILTERS[lane].groups.find((group) => group.key === key)!;
}

const labels = (options: ReturnType<typeof chipOptions>) => options.map((option) => option.label);

test("the board's chips keep their labels", () => {
  assert.deepEqual(labels(row("new", "win").options), ["Any", "5m", "15m", "1h", "24h"]);
  assert.deepEqual(labels(row("new", "mcMin").options), ["Any", "$5K", "$10K", "$25K"]);
  assert.deepEqual(labels(row("graduated", "hold").options), ["Any", "500+", "1K+", "1.5K+"]);
  assert.deepEqual(labels(row("graduated", "last").options), ["Any", "1m", "5m", "1h"]);
});

test("a value picked on the desktop shows on the phone as its own chip, in number order", () => {
  // Desktop holders preset 25+ on New (the phone offers 10, 50, 100).
  assert.deepEqual(labels(chipOptions(row("new", "hold"), ["25"])), ["Any", "10+", "25+", "50+", "100+"]);
  // A typed market cap of 1.2345M on Graduated, past every chip.
  assert.deepEqual(labels(chipOptions(row("graduated", "mcMax"), ["1234500"])).at(-1), "$1.23M");
  // Desktop last trade of 10 minutes, stored in seconds.
  assert.deepEqual(labels(chipOptions(row("graduated", "last"), ["600"])), ["Any", "1m", "5m", "10m", "1h"]);
  assert.equal(chipOptions(row("new", "win"), ["90"]).find((option) => option.value === "90")?.label, "90m");
  // Desktop holders 250+ on Graduated, below the phone's first chip.
  assert.deepEqual(labels(chipOptions(row("graduated", "hold"), ["250"])), ["Any", "250+", "500+", "1K+", "1.5K+"]);
  // The value held from the sheet's opening and a newer pick both show, each once.
  assert.deepEqual(labels(chipOptions(row("new", "hold"), ["25", "75", "25"])), ["Any", "10+", "25+", "50+", "75+", "100+"]);
});

test("a stored value whose short label is a chip's is spelled out", () => {
  // A typed $10.004K cap stores 10004, which rounds to the $10K chip's label.
  assert.deepEqual(labels(chipOptions(row("new", "mcMin"), ["10004"])), ["Any", "$5K", "$10K", "$10,004", "$25K"]);
});

test("a short number takes the next suffix when it rounds up to it", () => {
  assert.equal(compactNumber(999), "999");
  assert.equal(compactNumber(12_500), "12.5K");
  assert.equal(compactNumber(999_999), "1M");
  assert.equal(compactNumber(999_999_999), "1B");
  // Rounding up at the next suffix alone does not take it.
  assert.equal(compactNumber(995_001_001), "995M");
  assert.equal(compactNumber(999_995), "1M");
  assert.equal(compactNumber(999_994), "999.99K");
});

test("a value the row offers, Any, or a row without numbers adds no chip", () => {
  const hold = row("new", "hold");
  assert.equal(chipOptions(hold, ["50"]), hold.options);
  assert.equal(chipOptions(hold, [ANY]), hold.options);
  assert.equal(chipOptions(TRENDING_SORT, ["anything"]), TRENDING_SORT.options);
});
