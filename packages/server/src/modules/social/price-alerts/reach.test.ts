import assert from "node:assert/strict";
import test from "node:test";

import { createCheck, TradesUnclear, type AlertTrade, type CheckInputs, type WaitingAlert } from "./reach.ts";

const INPUTS: CheckInputs = { through: 1_000, decimals: 6, quoteDecimals: 9 };

/** A trade at a price in SUI atoms per coin atom, when a SUI was worth `quoteUsd`. */
const trade = (timestampMs: number, price: string | null, quoteUsd: string | null = "2", cursor = `${timestampMs}:0:0:0`): AlertTrade => ({ cursor, timestampMs, price, quoteUsd });
const waiting = (alert: Partial<WaitingAlert> = {}): WaitingAlert => ({ alertId: "a", unit: "price_quote", direction: "above", level: "1", coin_count: "1", checkedMs: 0, ...alert });

/** When one alert's level was reached, in the whole list of a coin's trades, the oldest first. */
function reachedAt(alert: Partial<WaitingAlert>, trades: readonly AlertTrade[]) {
  const check = createCheck([waiting(alert)], INPUTS);
  check.trades(trades.toReversed());
  check.allSince(0);
  return check.take()[0]!.reachedMs;
}

test("a price is told in whole coins, dollars and market cap", () => {
  // 1,000 SUI atoms per coin atom is one SUI per coin: $2, and $2,000 for the thousand coins there are.
  const trades = [trade(5, "1000")];
  for (const [unit, level, coin_count] of [["price_quote", "1", "1"], ["price_usd", "2", "1"], ["market_cap_usd", "2000", "1000"]] as const) {
    assert.equal(reachedAt({ unit, level, coin_count }, trades), 5);
    assert.equal(reachedAt({ unit, level: `${level}.000000000000000000000001`, coin_count }, trades), null);
    assert.equal(reachedAt({ unit, level, coin_count, direction: "below" }, trades), 5);
    assert.equal(reachedAt({ unit, level: `${Number(level) - 1}.999999999999999999999999`, coin_count, direction: "below" }, trades), null);
  }
});

test("a level a hair from the price is not reached", () => {
  assert.equal(reachedAt({ level: "1.000000000000005" }, [trade(5, "1000")]), null);
  assert.equal(reachedAt({ level: "1" }, [trade(5, "1000.000000000005")]), 5);
  assert.equal(reachedAt({ level: "1", direction: "below" }, [trade(5, "1000.000000000005")]), null);
  assert.equal(reachedAt({ unit: "price_usd", level: "1.9999999999" }, [trade(5, "1000", "1.9999999999")]), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "2" }, [trade(5, "1000", "1.9999999999")]), null);
});

test("the first crossing counts, from the time the alert was last checked", () => {
  const trades = [trade(1, "3000"), trade(3, "500"), trade(5, "2000"), trade(7, "4000")];
  assert.equal(reachedAt({ level: "2", checkedMs: 2 }, trades), 5);
  assert.equal(reachedAt({ level: "2", checkedMs: 6 }, trades), 7);
  assert.equal(reachedAt({ level: "2", checkedMs: 8 }, trades), null);
});

test("each trade counts at its own dollar rate, and one without a rate, or with one of zero, reaches no level in dollars", () => {
  const usd = (level: string, trades: readonly AlertTrade[], direction: "above" | "below" = "above") => reachedAt({ unit: "price_usd", level, direction }, trades);
  assert.equal(usd("4", [trade(4, "3000", "1"), trade(6, "1000", "2"), trade(8, "1000", "4")]), 8, "never one trade's price at another's rate");
  for (const none of [null, "0", "0.00"]) {
    assert.equal(usd("1", [trade(4, "3000", none)]), null);
    assert.equal(usd("1", [trade(4, "3000", none)], "below"), null);
    assert.equal(reachedAt({ level: "3" }, [trade(4, "3000", none)]), 4, "its price in SUI is known");
  }
  assert.equal(usd("1", [trade(4, null), trade(5, "0")], "below"), null, "no price");
});

test("a market cap is one fixed price, whatever the other alerts on the coin were set at", () => {
  // The same $2,000 set when there were 1,000 coins and when there were 500: $2 a coin and $4 a coin.
  const check = createCheck([waiting({ alertId: "early", unit: "market_cap_usd", level: "2000", coin_count: "1000" }), waiting({ alertId: "late", unit: "market_cap_usd", level: "2000", coin_count: "500" }), waiting({ alertId: "price", unit: "price_usd", level: "3" })], INPUTS);
  check.trades([trade(9, "2000"), trade(7, "1500"), trade(5, "1000"), trade(3, "999")]);
  check.allSince(0);
  assert.deepEqual(check.take().map(({ alert, reachedMs }) => [alert.alertId, reachedMs]), [["early", 5], ["late", 9], ["price", 7]]);
});

test("each alert is judged as soon as all it needs was handed over, whatever the others need", () => {
  const check = createCheck([10, 7, 6, 2_000].map((checkedMs) => waiting({ alertId: String(checkedMs), checkedMs })), INPUTS);
  const taken = () => check.take().map(({ alert, checkedMs, reachedMs }) => [alert.alertId, checkedMs, reachedMs]);
  assert.deepEqual(taken(), [["2000", 2_000, null]], "no trade is as late as its start, and it never goes back");
  check.trades([trade(12, "3000"), trade(9, "1")]);
  assert.deepEqual(taken(), [["10", 1_000, 12]]);
  check.trades([trade(7, "1000", "2", "7:2:0:0"), trade(7, "1", "2", "7:1:0:0")]);
  assert.deepEqual(taken(), [], "others of that millisecond may follow");
  check.keep(({ alertId }) => alertId === "6");
  check.allSince(7);
  assert.deepEqual([taken(), check.open().size], [[], 1], "7 no longer stands, and 6 needs more");
  check.allSince(0);
  assert.deepEqual([taken(), check.open().size], [[["6", 1_000, 7]], 0]);
});

test("trades must go back one by one, from the time they are served to", () => {
  const check = createCheck([waiting({ checkedMs: 5 })], INPUTS);
  assert.throws(() => check.trades([trade(1_001, "1000")]), TradesUnclear);
  check.trades([trade(9, "1"), trade(8, "1")]);
  for (const wrong of [[trade(9, "1"), trade(8, "1")], [trade(8, "1")], [trade(7, "1000"), trade(8, "1", "2", "6:0:0:0")], [trade(9, "1000", "2", "7:0:0:0")]]) assert.throws(() => check.trades(wrong), TradesUnclear);
  // Nothing of a page that cannot be right was taken, so the right one goes on from the same place.
  check.trades([trade(4, "1")]);
  assert.deepEqual(check.take().map(({ reachedMs }) => reachedMs), [null]);
});

test("many levels on one coin are each reached at their own time", () => {
  const alerts = Array.from({ length: 6 }, (_, index) => waiting({ alertId: String(index), direction: index % 2 ? "below" : "above", level: String(index + 1) }));
  const check = createCheck(alerts, INPUTS);
  check.trades([trade(4, "5500"), trade(3, "1500"), trade(2, "3500"), trade(1, "2500")]);
  check.allSince(0);
  assert.deepEqual(check.take().map(({ reachedMs }) => reachedMs), [1, 3, 2, 1, 4, 1]);
});
