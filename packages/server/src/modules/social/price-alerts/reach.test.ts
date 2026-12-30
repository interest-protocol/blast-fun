import assert from "node:assert/strict";
import test from "node:test";

import { createReach, type AlertTrade, type CoinScale, type QuoteRate, type WaitingAlert } from "./reach.ts";

const SUI = 10n ** 9n;
const SCALE: CoinScale = { decimals: 6, quoteDecimals: 9, circulating: String(1_000n * 10n ** 6n) };

/** One SUI at a price in SUI atoms per coin atom, and what a SUI was worth. */
const trade = (timestampMs: number, price: string, volumeUsd: string | null = "2", quoteAmount = SUI): AlertTrade => ({ timestampMs, price, volumeUsd, quoteAmount });

/** When one alert was reached by trades listed oldest first. */
function reachedAt(alert: Partial<WaitingAlert>, trades: readonly AlertTrade[], rates: readonly QuoteRate[] = [], scale = SCALE, through = 1_000) {
  const reach = createReach([{ alertId: "a", unit: "price_quote", direction: "above", level: "1", checkedMs: 0, ...alert }], rates, scale, through);
  trades.toReversed().forEach(reach.trade);
  return reach.reached.get("a") ?? null;
}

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
  const third = [trade(5, "1000", "1", 3n * SUI)];
  assert.equal(reachedAt({ unit: "price_usd", level: "0.333333333333333333333333" }, third), 5);
  assert.equal(reachedAt({ unit: "price_usd", level: "0.333333333333333333333334" }, third), null);
});

test("the first crossing counts, from the time the alert was last checked", () => {
  const trades = [trade(1, "3000"), trade(3, "500"), trade(5, "2000"), trade(7, "4000")];
  assert.equal(reachedAt({ level: "2", checkedMs: 2 }, trades), 5);
  assert.equal(reachedAt({ level: "2", checkedMs: 6 }, trades), 7);
  assert.equal(reachedAt({ level: "2", checkedMs: 8 }, trades), null);
});

test("each trade has its own dollar rate, and a rate the last trade before it", () => {
  const peak = [trade(4, "3000", "1"), trade(6, "1000", "1")];
  // $3 at most. SUI doubled only after the coin had fallen.
  assert.equal(reachedAt({ unit: "price_usd", level: "4" }, peak, [{ at: 6, usd: "2" }, { at: 9, usd: "2" }]), null);
  // Exactly at a trade's time, a new rate is that trade's price now.
  assert.equal(reachedAt({ unit: "price_usd", level: "4" }, [trade(4, "3000", "1")], [{ at: 4, usd: "2" }]), 4);
  assert.equal(reachedAt({ unit: "price_usd", level: "2" }, peak.slice(1), [{ at: 9, usd: "2" }, { at: 8, usd: "1" }]), 9);
  assert.equal(reachedAt({ unit: "price_usd", level: "2" }, peak.slice(1), [{ at: 9, usd: "2" }], SCALE, 8), null, "the trades do not reach that far");
});

test("what is not known in dollars is not judged in dollars", () => {
  const trades = [trade(4, "3000", null), trade(5, "3000", "0.009"), trade(6, "3000", "0"), trade(7, "1000", "2")];
  assert.equal(reachedAt({ unit: "price_usd", level: "2" }, trades), 7);
  assert.equal(reachedAt({ unit: "price_usd", level: "1", direction: "below" }, trades), null);
  assert.equal(reachedAt({ unit: "price_quote", level: "2" }, trades), 4);
  assert.equal(reachedAt({ unit: "market_cap_usd", level: "1" }, trades, [{ at: 8, usd: "2" }], { ...SCALE, circulating: null }), null);
});

test("many levels on one coin are each reached at their own time", () => {
  const alerts = Array.from({ length: 6 }, (_, index) => ({ alertId: String(index), unit: "price_quote" as const, direction: index % 2 ? "below" as const : "above" as const, level: String(index + 1), checkedMs: 0 }));
  const reach = createReach(alerts, [], SCALE, 10);
  [trade(1, "2500"), trade(2, "3500"), trade(3, "1500"), trade(4, "5500")].reverse().forEach(reach.trade);
  assert.deepEqual(Object.fromEntries(reach.reached), { 0: 1, 1: 3, 2: 2, 3: 1, 4: 4, 5: 1 });
});
