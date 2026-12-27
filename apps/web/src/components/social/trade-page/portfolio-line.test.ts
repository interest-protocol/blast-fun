import assert from "node:assert/strict";
import test from "node:test";

import { spanValues } from "./portfolio-line.ts";

const days = (...list: readonly (readonly [day: string, usd: number])[]) => list.map(([day, usd]) => ({ day, value_usd: usd.toFixed(2) }));

test("a span is drawn only when its days are saved", () => {
  const points = days(["2026-12-15", 10], ["2026-12-20", 20], ["2026-12-21", 30], ["2026-12-27", 60]);
  assert.deepEqual(spanValues(points, "1w"), [20, 30, 35, 40, 45, 50, 55, 60], "one value a day, straight over the days that were not saved");
  assert.equal(spanValues(points, "1m"), null);
  assert.equal(spanValues(points, "all")?.length, 13);
});

test("a week does not begin on a day from another week", () => {
  assert.equal(spanValues(days(["2026-12-01", 10], ["2026-12-27", 40]), "1w"), null);
  assert.equal(spanValues(days(["2026-12-18", 10], ["2026-12-27", 40]), "1w")?.length, 10);
});

test("one day is no line", () => {
  assert.equal(spanValues(days(["2026-12-27", 40]), "all"), null);
  assert.equal(spanValues([], "all"), null);
});
