import assert from "node:assert/strict";
import test from "node:test";

import { createJudge, type AlertTrade, type WaitingAlert } from "./reach.ts";

const PLACES = { decimals: 6, quoteDecimals: 9 };

/** A trade at a price in SUI atoms per coin atom, when a SUI was worth `quoteUsd`. */
const trade = (timestampMs: number, price: string | null, quoteUsd: string | null = "2"): AlertTrade => ({ timestampMs, price, quoteUsd });
const waiting = (alert: Partial<WaitingAlert> = {}): WaitingAlert => ({ alertId: "a", unit: "price_quote", direction: "above", level: "1", coin_count: "1", checkedMs: 0, ...alert });

/** Holds alerts against trades listed oldest first, given in pages of a size, which are all there are unless `from` says otherwise. */
function judge(alerts: readonly WaitingAlert[], trades: readonly AlertTrade[], { from = 0, gaps = [], page = 2 }: Readonly<{ from?: number; gaps?: readonly (readonly [number, number])[]; page?: number }> = {}) {
  const all = createJudge(alerts, PLACES);
  for (let newest = trades.length; newest > 0; newest -= page) all.trades(trades.slice(Math.max(0, newest - page), newest).toReversed());
  gaps.forEach(([first, last]) => { all.missing(first, last); });
  return all.settled(from, 1_000);
}
const reachedAt = (alert: Partial<WaitingAlert>, trades: readonly AlertTrade[]) => judge([waiting(alert)], trades)[0]!.reachedMs;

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
  const alerts = [waiting({ alertId: "early", unit: "market_cap_usd", level: "2000", coin_count: "1000" }), waiting({ alertId: "late", unit: "market_cap_usd", level: "2000", coin_count: "500" }), waiting({ alertId: "price", unit: "price_usd", level: "3" })];
  assert.deepEqual(judge(alerts, [trade(3, "999"), trade(5, "1000"), trade(7, "1500"), trade(9, "2000")]).map(({ alert, reachedMs }) => [alert.alertId, reachedMs]), [["early", 5], ["late", 9], ["price", 7]]);
});

test("alerts are settled whose every trade was given, and the others are left", () => {
  const alerts = [10, 7, 6, 1_000, 2_000].map((checkedMs) => waiting({ alertId: String(checkedMs), checkedMs }));
  const settled = (from: number) => judge(alerts, [trade(7, "1000"), trade(9, "1"), trade(12, "3000")], { from }).map(({ alert, checkedMs, reachedMs, tradesLost }) => [alert.alertId, checkedMs, reachedMs, tradesLost]);
  assert.deepEqual(settled(8), [["10", 1_000, 12, false]], "others of the oldest trade's millisecond may be missing");
  assert.deepEqual(settled(0), [["10", 1_000, 12, false], ["7", 1_000, 7, false], ["6", 1_000, 7, false]], "none goes back");
});

test("an alert may miss a trade that came since it was set and before it was reached", () => {
  const lost = (gaps: readonly (readonly [number, number])[], level = "2") => judge([waiting({ checkedMs: 5, level })], [trade(6, "1"), trade(9, "3000")], { gaps })[0]!.tradesLost;
  assert.deepEqual([lost([]), lost([[4, 4]]), lost([[0, 5]]), lost([[7, 7]]), lost([[4, 4], [7, 12]])], [false, false, true, true, true]);
  assert.deepEqual([lost([[10, 12]]), lost([[10, 12]], "4")], [false, true], "what comes after a crossing changes nothing of it");
});

test("the same is found whatever size the pages have", () => {
  let state = 7;
  const next = (below: number) => (state = (state * 1_103_515_245 + 12_345) % 2 ** 31) % below;
  const trades = Array.from({ length: 60 }, (_, index) => trade(Math.floor(index / 2), String(500 + 250 * next(12))));
  const alerts = Array.from({ length: 80 }, (_, index) => waiting({ alertId: String(index), direction: next(2) ? "above" : "below", level: String(0.5 + 0.25 * next(12)), checkedMs: next(32) }));
  const expected = alerts.map(({ direction, level, checkedMs }) => trades.find(({ timestampMs, price }) => timestampMs >= checkedMs && (direction === "above" ? Number(price) >= 1_000 * Number(level) : Number(price) <= 1_000 * Number(level)))?.timestampMs ?? null);
  for (const page of [1, 3, 7, 60]) assert.deepEqual(judge(alerts, trades, { page }).map(({ reachedMs }) => reachedMs), expected);
});

test("many levels on one coin are each reached at their own time", () => {
  const alerts = Array.from({ length: 6 }, (_, index) => waiting({ alertId: String(index), direction: index % 2 ? "below" : "above", level: String(index + 1) }));
  assert.deepEqual(judge(alerts, [trade(1, "2500"), trade(2, "3500"), trade(3, "1500"), trade(4, "5500")]).map(({ reachedMs }) => reachedMs), [1, 3, 2, 1, 4, 1]);
});
