import assert from "node:assert/strict";
import { test } from "node:test";
import { filterLabel } from "#web/components/blast-ui/blocks/home/trending-orders.ts";
import { NO_TAB_FILTER, type LaneChoice, type TabFilter } from "./app-home-model.ts";
import { laneFiltersOn, passesTabFilter, trendingFiltersOn, withAge, withRange } from "./tab-filters.ts";

test("a tab's Filters keep rows inside each set range; an unknown figure fails a set range", () => {
  const filter = withRange(withRange(NO_TAB_FILTER, "mc", "min", "10K"), "vol", "max", "1M");
  assert.equal(passesTabFilter(filter, { mc: "25000", vol: "5000" }), true);
  assert.equal(passesTabFilter(filter, { mc: "9999", vol: "5000" }), false);
  assert.equal(passesTabFilter(filter, { mc: "25000", vol: "2000000" }), false);
  assert.equal(passesTabFilter(filter, { mc: null, vol: "5000" }), false);
  // An end that does not read filters nothing; clearing a box drops it.
  assert.equal(passesTabFilter(withRange(NO_TAB_FILTER, "mc", "min", "abc"), { mc: null }), true);
  assert.deepEqual(withRange(filter, "mc", "min", "").ranges.mc, {});
});

test("Trending's age keeps coins launched within it, and Any drops it", () => {
  const day = withAge(NO_TAB_FILTER, "1440");
  assert.equal(passesTabFilter(day, { age: "1439.5" }), true);
  assert.equal(passesTabFilter(day, { age: "1441" }), false);
  assert.equal(passesTabFilter(day, { age: null }), false, "a coin with no launch time is not a new one");
  assert.equal(passesTabFilter(withAge(day, "any"), { age: null }), true);
});

test("each of Trending's filters that is on says itself, and turns off alone", () => {
  let filter: TabFilter = withAge(withRange(withRange(withRange(NO_TAB_FILTER, "mc", "min", "10K"), "mc", "max", "1M"), "liq", "min", "1K"), "10080");
  const on = () => trendingFiltersOn(filter, "6h", (next) => { filter = next; });
  assert.deepEqual(on().map((one) => one.label), ["MCap $10K–$1M", "Liq $1K+", "Under 7d old"]);
  on()[0]!.onClear();
  assert.deepEqual(filter.ranges, { liq: { min: "1K" }, age: { max: "10080" } });
  on()[1]!.onClear();
  on()[0]!.onClear();
  assert.equal(filter, NO_TAB_FILTER);
  assert.deepEqual(trendingFiltersOn(withRange(NO_TAB_FILTER, "vol", "max", "5M"), "6h", () => {}).map((one) => one.label), ["Vol 6h Up to $5M"]);
  assert.deepEqual(trendingFiltersOn(withRange(NO_TAB_FILTER, "mc", "min", "abc"), "6h", () => {}), [], "text that does not read filters nothing");
});

test("a lane's filters that are on say themselves, and turn off alone", () => {
  let choice: LaneChoice = { rows: { win: "1440", mcMin: "5000", mcMax: "50000", vol: "1000", liq: "5000", hold: "50", last: "300" }, known: true };
  const on = () => laneFiltersOn("graduated", choice, (next) => { choice = next; });
  assert.deepEqual(on().map((one) => one.label), ["MCap $5K–$50K", "Under 24h old", "Vol 24h $1K+", "Liq $5K+", "50+ holders", "Traded in 5m", "Verified"]);
  on()[0]!.onClear();
  on().at(-1)!.onClear();
  assert.deepEqual(choice, { rows: { win: "1440", vol: "1000", liq: "5000", hold: "50", last: "300" }, known: false });
  assert.deepEqual(laneFiltersOn("graduating", { rows: { prog: "75" }, known: false }, () => {}).map((one) => one.label), ["75%+ bonded"]);
});

test("the Filters button says what is set", () => {
  assert.equal(filterLabel({ rangeOn: false }), "Filters");
  assert.equal(filterLabel({ sorted: "Newest", rangeOn: true }), "Filters: sorted by Newest, range set");
});
