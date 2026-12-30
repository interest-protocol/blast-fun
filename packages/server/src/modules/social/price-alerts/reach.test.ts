import assert from "node:assert/strict";
import test from "node:test";

import { createCheck, TradesUnclear, type AlertTrade, type CheckInputs, type WaitingAlert } from "./reach.ts";

const SUI = 10n ** 9n;
const INPUTS: CheckInputs = { through: 1_000, decimals: 6, quoteDecimals: 9, circulating: String(1_000n * 10n ** 6n) };

/** One SUI at a price in SUI atoms per coin atom, when a SUI was worth `quoteUsd`. */
const trade = (timestampMs: number, price: string | null, quoteUsd: string | null = "2"): AlertTrade => ({ timestampMs, price, quoteUsd, volumeUsd: quoteUsd, quoteAmount: SUI });
/** A trade that only says what all of it was worth. */
const worth = (volumeUsd: string, quoteAmount = SUI): AlertTrade => ({ timestampMs: 5, price: "1000", quoteUsd: null, volumeUsd, quoteAmount });

/** What one alert's check finds in trades listed oldest first; undefined when it cannot be judged. */
function judged(alert: Partial<WaitingAlert>, trades: readonly AlertTrade[], inputs: Partial<CheckInputs> = {}) {
  const check = createCheck([{ alertId: "a", unit: "price_quote", direction: "above", level: "1", checkedMs: 0, ...alert }], { ...INPUTS, ...inputs });
  trades.toReversed().forEach(check.trade);
  return check.done()[0];
}
const reachedAt = (...check: Parameters<typeof judged>) => judged(...check)!.reachedMs;

test("a price is told in whole coins, dollars and market cap", () => {
  // 1,000 SUI atoms per coin atom is one SUI per coin: $2, and $2,000 for the thousand coins there are.
  const trades = [trade(5, "1000")];
  for (const [unit, level] of [["price_quote", "1"], ["price_usd", "2"], ["market_cap_usd", "2000"]] as const) {
    assert.equal(reachedAt({ unit, level }, trades), 5);
    assert.equal(reachedAt({ unit, level: `${level}.000000000000000000000001` }, trades), null);
    assert.equal(reachedAt({ unit, level, direction: "below" }, trades), 5);
    assert.equal(reachedAt({ unit, level: `${Number(level) - 1}.999999999999999999999999`, direction: "below" }, trades), null);
  }
});

test("a level a hair from the price is not reached", () => {
  assert.equal(reachedAt({ level: "1.000000000000005" }, [trade(5, "1000")]), null);
  assert.equal(reachedAt({ level: "1" }, [trade(5, "1000.000000000005")]), 5);
  assert.equal(reachedAt({ level: "1", direction: "below" }, [trade(5, "1000.000000000005")]), null);
  // The rate of a trade that does not divide evenly: $1 for 3 SUI.
  const third = [worth("1", 3n * SUI)];
  assert.equal(reachedAt({ unit: "price_usd", level: "0.333333333333333333333333" }, third), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "0.333333333333333333333334" }, third), null);
});

test("a level that a trade touches exactly at its own rate is reached, however its value was cut", () => {
  // One atom of a SUI worth $1.9999999999: its value is cut to 18 places, its rate is not.
  const tiny = { ...worth("0.000000001999999999", 1n), quoteUsd: "1.9999999999" };
  assert.equal(reachedAt({ unit: "price_usd", level: "1.9999999999" }, [tiny]), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "1.9999999999", direction: "below" }, [tiny]), 5);
  // Without the rate it says $1.999999999 to $2, and only what is certain counts.
  const cut = [{ ...tiny, quoteUsd: null }];
  assert.equal(reachedAt({ unit: "price_usd", level: "1.999999999" }, cut), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "1.9999999991" }, cut), null);
  assert.equal(reachedAt({ unit: "price_usd", level: "2", direction: "below" }, cut), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "1.9999999999", direction: "below" }, cut), null);
  assert.equal(reachedAt({ unit: "price_usd", level: "2", direction: "below" }, [worth("0", 1n)]), 5, "less than the least it can say");
  assert.equal(reachedAt({ unit: "price_usd", level: "0.0000000001", direction: "below" }, [worth("0", 1n)]), null);
});

test("the first crossing counts, from the time the alert was last checked", () => {
  const trades = [trade(1, "3000"), trade(3, "500"), trade(5, "2000"), trade(7, "4000")];
  assert.equal(reachedAt({ level: "2", checkedMs: 2 }, trades), 5);
  assert.equal(reachedAt({ level: "2", checkedMs: 6 }, trades), 7);
  assert.equal(reachedAt({ level: "2", checkedMs: 8 }, trades), null);
});

test("each trade counts at its own dollar rate, and one without a rate reaches no level in dollars", () => {
  const usd = (level: string, trades: readonly AlertTrade[]) => reachedAt({ unit: "price_usd", level }, trades);
  assert.equal(usd("4", [trade(4, "3000", "1"), trade(6, "1000", "2"), trade(8, "1000", "4")]), 8, "never one trade's price at another's rate");
  assert.equal(usd("1", [trade(4, "3000", null)]), null);
  assert.equal(reachedAt({ level: "3" }, [trade(4, "3000", null)]), 4, "its price in SUI is known");
  assert.equal(usd("1", [trade(4, null)]), null);
});

test("an alert is checked as far as the trades go, and a market cap only while the coins in circulation are known", () => {
  const trades = [trade(4, "3000"), trade(700, "1000")];
  const known = (inputs: Partial<CheckInputs>) => (["price_quote", "price_usd", "market_cap_usd"] as const).map((unit) => judged({ unit, level: "9000000" }, trades, inputs)?.checkedMs);
  assert.deepEqual(known({}), [1_000, 1_000, 1_000]);
  assert.deepEqual(known({ circulating: null }), [1_000, 1_000, undefined]);
  assert.deepEqual(known({ circulating: "0" }), [1_000, 1_000, undefined]);
  assert.equal(judged({ checkedMs: 2_000 }, trades)!.checkedMs, 2_000, "never back");
});

test("trades must come newest first, and none after the time they are served to", () => {
  const check = () => createCheck([{ alertId: "a", unit: "price_quote", direction: "above", level: "1", checkedMs: 5 }], INPUTS);
  const backwards = check();
  backwards.trade(trade(7, "1"));
  assert.throws(() => backwards.trade(trade(8, "1")), TradesUnclear);
  assert.throws(() => check().trade(trade(1_001, "1")), TradesUnclear);
  // Those within the alert's first millisecond are all needed.
  const back = check();
  assert.deepEqual([5, 5, 4].map((at) => { back.trade(trade(at, "1")); return back.whole(); }), [false, false, true]);
});

test("many levels on one coin are each reached at their own time", () => {
  const alerts = Array.from({ length: 6 }, (_, index) => ({ alertId: String(index), unit: "price_quote" as const, direction: index % 2 ? "below" as const : "above" as const, level: String(index + 1), checkedMs: 0 }));
  const check = createCheck(alerts, INPUTS);
  [trade(1, "2500"), trade(2, "3500"), trade(3, "1500"), trade(4, "5500")].reverse().forEach(check.trade);
  assert.deepEqual(check.done().map(({ reachedMs }) => reachedMs), [1, 3, 2, 1, 4, 1]);
});
