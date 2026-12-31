import assert from "node:assert/strict";
import test from "node:test";
import { ALL_FACTS, factsOf, latelyText, profitText, spanText, stillHolds, widened, type PersonAction } from "./people.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.UTC(2026, 11, 30);

test("how long reads in one unit and is never rounded up", () => {
  assert.deepEqual([0, 59_000, 61_000, 23.9 * HOUR, 6.9 * DAY, 45 * DAY, 364 * DAY, 400 * DAY].map(spanText), ["<1m", "<1m", "1m", "23h", "6d", "1mo", "12mo", "1y"]);
});

test("Lately says the last trade, and after a month without one that nothing happened", () => {
  const said = (action: PersonAction | null, ago: number) => latelyText({ action, actionMs: now - ago }, now);
  assert.equal(said("first_buy", 10_000), "First buy just now");
  assert.equal(said("sell_part", 5 * HOUR), "Sold some 5h ago");
  assert.equal(said("buy_back", 6 * DAY), "Bought back 6d ago");
  assert.equal(said("buy_more", 31 * DAY), "Not traded in a month");
  assert.equal(said("buy_more", 95 * DAY), "Not traded in 3 months");
  assert.equal(said(null, 800 * DAY), "Not traded in 2 years");
  assert.equal(latelyText({ action: "buy_more", actionMs: null }, now), null);
  // The server draws the page without a clock.
  assert.equal(latelyText({ action: "buy_more", actionMs: now }, 0), null);
});

test("whether a trader still holds, from the part left or, without it, from the dollars", () => {
  const row = { received: false, valueUsd: null, action: "sell_all" } as const;
  assert.deepEqual([10_000, 9_950, 8_140, 5_500, 5_020, 4_499, 60, 0].map(heldBps => stillHolds({ ...row, heldBps })),
    ["Holds all", "Holds 99%", "Holds 81%", "Holds 55%", "Holds half", "Holds 44%", "Holds under 1%", "Sold all"]);
  assert.equal(stillHolds({ ...row, action: "sell_part", heldBps: 0 }), "Holds none", "the rest left without a sale");
  assert.equal(stillHolds({ ...row, heldBps: null }), null);
  assert.equal(stillHolds({ ...row, heldBps: null, valueUsd: "0.00" }), "Holds $0", "dollars to the cent cannot say that all of it is sold");
  assert.equal(stillHolds({ ...row, heldBps: null, valueUsd: "3.10" }), "Holds $3.10");
});

test("profit leads with dollars, shows a loss in full, and a huge win as its multiple", () => {
  const said = (profitUsd: string | null, profitBps: number | null) => { const text = profitText({ profitUsd, profitBps }); return text && [text.text, text.share, text.tone]; };
  assert.deepEqual(said("9810", 7_800), ["+$9.8K", "+78%", "up"]);
  assert.deepEqual(said("-2140", -1_510), ["−$2.1K", "−15%", "down"]);
  assert.deepEqual(said("8420", 142_000), ["+$8.4K", "15×", "up"]);
  assert.deepEqual(said("0.5", 4), ["+$0.50", "+<0.1%", "up"]);
  assert.deepEqual(said("0.00", 0), ["$0", null, undefined]);
  assert.deepEqual(said("12", null), ["+$12", null, "up"]);
  assert.equal(said(null, 100), null);
});

// Fails if one refresh without a figure takes its column away and every figure moves sideways.
test("a column nobody can fill is left out, and one that was there stays", () => {
  const none = factsOf([]);
  assert.deepEqual(none, { profit: false, buy: false, held: false, lately: false });
  assert.deepEqual(widened(ALL_FACTS, none), ALL_FACTS);
  assert.equal(widened(ALL_FACTS, none), ALL_FACTS, "the same object, so nothing is drawn again");
});
