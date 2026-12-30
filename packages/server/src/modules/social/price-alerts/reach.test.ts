import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createCheck, TradesUnclear, type AlertTrade, type CheckInputs, type QuoteRate, type WaitingAlert } from "./reach.ts";

const SUI = 10n ** 9n;
const INPUTS: CheckInputs = { through: 1_000, rates: [{ asOf: 1_000, seenAt: 1_000, usd: "0.000001" }], decimals: 6, quote: { coinType: SUI_COIN_TYPE, decimals: 9 }, circulating: String(1_000n * 10n ** 6n) };

/** One SUI at a price in SUI atoms per coin atom, and what a SUI was worth. */
const trade = (timestampMs: number, price: string, volumeUsd: string | null = "2", quoteAmount = SUI): AlertTrade => ({ timestampMs, quote: SUI_COIN_TYPE, price, volumeUsd, quoteAmount });
const rate = (asOf: number, usd: string, seenAt = asOf): QuoteRate => ({ asOf, seenAt, usd });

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
    assert.equal(reachedAt({ unit, level, direction: "below" }, trades, { rates: [rate(1_000, "9")] }), 5);
    assert.equal(reachedAt({ unit, level: `${Number(level) - 1}.999999999999999999999999`, direction: "below" }, trades, { rates: [rate(1_000, "9")] }), null);
  }
});

test("a level a hair from the price is not reached", () => {
  assert.equal(reachedAt({ level: "1.000000000000005" }, [trade(5, "1000")]), null);
  assert.equal(reachedAt({ level: "1" }, [trade(5, "1000.000000000005")]), 5);
  assert.equal(reachedAt({ level: "1", direction: "below" }, [trade(5, "1000.000000000005")]), null);
  // The rate of a trade that does not divide evenly: $1 for 3 SUI.
  const third = [trade(5, "1000", "1", 3n * SUI)];
  assert.equal(reachedAt({ unit: "price_usd", level: "0.333333333333333333333333" }, third), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "0.333333333333333333333334" }, third), null);
});

test("where the engine cut a dollar value off, only what is certain counts", () => {
  // One atom of a SUI worth $1.9999999999, cut to 18 places. It says $1.999999999 to $2.
  const cut = [trade(5, "1000", "0.000000001999999999", 1n)];
  const rates = { rates: [rate(1_000, "9")] };
  assert.equal(reachedAt({ unit: "price_usd", level: "1.999999999" }, cut, rates), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "1.9999999991" }, cut, rates), 1_000);
  assert.equal(reachedAt({ unit: "price_usd", level: "2", direction: "below" }, cut, rates), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "1.9999999999", direction: "below" }, cut, rates), null);
  assert.equal(reachedAt({ unit: "price_usd", level: "2", direction: "below" }, [trade(5, "1000", "0", 1n)], rates), 5, "less than the least it can say");
  assert.equal(reachedAt({ unit: "price_usd", level: "0.0000000001", direction: "below" }, [trade(5, "1000", "0", 1n)], rates), null);
});

test("the first crossing counts, from the time the alert was last checked", () => {
  const trades = [trade(1, "3000"), trade(3, "500"), trade(5, "2000"), trade(7, "4000")];
  assert.equal(reachedAt({ level: "2", checkedMs: 2 }, trades), 5);
  assert.equal(reachedAt({ level: "2", checkedMs: 6 }, trades), 7);
  assert.equal(reachedAt({ level: "2", checkedMs: 8 }, trades), null);
});

test("a rate gives the last trade before it another value, and the trades after it until the next", () => {
  const peak = [trade(4, "3000", "1"), trade(6, "1000", "1")];
  const usd = (level: string, rates: readonly QuoteRate[], trades = peak, inputs = {}) => reachedAt({ unit: "price_usd", level }, trades, { rates, ...inputs });
  assert.equal(usd("4", [rate(6, "2"), rate(9, "2")]), null, "SUI doubled only after the coin had fallen");
  assert.equal(usd("4", [rate(5, "2")]), 5);
  assert.equal(usd("4", [rate(5, "2")], peak.slice(0, 1), { through: 4 }), null, "the trades do not reach that far");
  assert.equal(usd("2", [rate(8, "1"), rate(9, "2")]), 4);
  // The engine still had the old rate at the trade, and the new one was published before it.
  assert.equal(usd("6", [rate(3, "2", 5)]), 4);
  assert.equal(usd("6", [rate(3, "2", 3), rate(5, "1")]), null, "nothing says that rate was still the newest");
  assert.equal(reachedAt({ level: "2", checkedMs: 5 }, peak, { rates: [rate(5, "9")] }), null, "a level in SUI needs a trade");
});

test("an alert is checked as far as all it is made of is known", () => {
  const trades = [trade(4, "3000", null), trade(700, "1000")];
  const known = (unit: WaitingAlert["unit"], inputs: Partial<CheckInputs>) => judged({ unit, level: "9000000" }, trades, inputs)?.checkedMs;
  assert.deepEqual((["price_quote", "price_usd", "market_cap_usd"] as const).map((unit) => known(unit, { rates: [rate(100, "1", 990), rate(900, "1", 990)] })), [1_000, 900, 900]);
  assert.deepEqual((["price_quote", "price_usd", "market_cap_usd"] as const).map((unit) => known(unit, { circulating: null })), [1_000, 1_000, undefined]);
  assert.deepEqual((["price_quote", "price_usd", "market_cap_usd"] as const).map((unit) => known(unit, { rates: [] })), [1_000, undefined, undefined]);
  assert.equal(judged({ checkedMs: 2_000 }, trades)!.checkedMs, 2_000, "never back");
});

test("trades must come newest first, and none after the time they are served to", () => {
  const check = () => createCheck([{ alertId: "a", unit: "price_quote", direction: "above", level: "1", checkedMs: 5 }], INPUTS);
  const backwards = check();
  backwards.trade(trade(7, "1"));
  assert.throws(() => backwards.trade(trade(8, "1")), TradesUnclear);
  assert.throws(() => check().trade(trade(1_001, "1")), TradesUnclear);
  assert.throws(() => check().trade({ ...trade(7, "1"), quote: null }), TradesUnclear);
  // Those paid in another coin are not judged, but they show whether the order is right.
  const other = { ...trade(6, "9000"), quote: USDC_COIN_TYPE };
  const mixed = check();
  mixed.trade(other);
  assert.equal(mixed.done()[0]!.reachedMs, null);
  assert.throws(() => mixed.trade(trade(7, "1")), TradesUnclear);
  // SUI's type has a short form.
  assert.equal(reachedAt({}, [{ ...trade(6, "9000"), quote: "0x2::sui::SUI" }]), 6);
  // The last one before the alert is needed too, if it has a price.
  const back = check();
  const whole = [trade(5, "1"), { ...trade(4, "1"), price: null }, trade(4, "1")].map((next) => { back.trade(next); return back.whole(); });
  assert.deepEqual(whole, [false, false, true]);
});

test("many levels on one coin are each reached at their own time", () => {
  const alerts = Array.from({ length: 6 }, (_, index) => ({ alertId: String(index), unit: "price_quote" as const, direction: index % 2 ? "below" as const : "above" as const, level: String(index + 1), checkedMs: 0 }));
  const check = createCheck(alerts, INPUTS);
  [trade(1, "2500"), trade(2, "3500"), trade(3, "1500"), trade(4, "5500")].reverse().forEach(check.trade);
  assert.deepEqual(check.done().map(({ reachedMs }) => reachedMs), [1, 3, 2, 1, 4, 1]);
});
