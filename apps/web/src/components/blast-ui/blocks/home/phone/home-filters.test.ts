import assert from "node:assert/strict";
import test from "node:test";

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
  assert.deepEqual(labels(chipOptions(row("new", "hold"), "25")), ["Any", "10+", "25+", "50+", "100+"]);
  // A typed market cap of 1.2345M on Graduated, past every chip.
  assert.deepEqual(labels(chipOptions(row("graduated", "mcMax"), "1234500")).at(-1), "$1.23M");
  // Desktop last trade of 10 minutes, stored in seconds.
  assert.deepEqual(labels(chipOptions(row("graduated", "last"), "600")), ["Any", "1m", "5m", "10m", "1h"]);
  assert.equal(chipOptions(row("new", "win"), "90").find((option) => option.value === "90")?.label, "90m");
});

test("a value the row offers, Any, or a row without numbers adds no chip", () => {
  const hold = row("new", "hold");
  assert.equal(chipOptions(hold, "50"), hold.options);
  assert.equal(chipOptions(hold, ANY), hold.options);
  assert.equal(chipOptions(TRENDING_SORT, "anything"), TRENDING_SORT.options);
});
