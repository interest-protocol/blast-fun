import assert from "node:assert/strict";
import test from "node:test";
import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";

import { alertAt, alertLevelText, alertValue, crosses, unseenAlerts, waits, withAlert, withoutAlert, withSeen, type AlertPlot } from "./price-alert-model.ts";

const COIN = `0x${"3".repeat(64)}::froggy::FROGGY`;
const alert = (over: Partial<PriceAlert> = {}): PriceAlert => ({
  alert_id: "a", unit: "market_cap_usd", direction: "above", level: "5000000", coin_count: "1000000000", armed_ms: 1, reached_ms: null, set_no: "1", trades_lost: false, seen: false,
  coin: { coin_type: COIN, presale_id: null, symbol: "FROGGY", name: "Froggy", icon_url: null, quote_type: `0x${"0".repeat(63)}2::sui::SUI`, quote_symbol: "SUI" }, ...over,
});
/** A chart in market cap dollars, of a billion coins, with SUI at $2. */
const CAP: AlertPlot = { dollar: true, quote: "SUI", rate: 2, coins: 1_000_000_000, marketCap: true };

test("a line is sent in the chart's own unit, above or below the price now, and never on it", () => {
  assert.deepEqual(alertAt(5e6, 4e6, CAP, COIN), { coin_type: COIN, unit: "market_cap_usd", direction: "above", level: "5000000" });
  assert.equal(alertAt(3e6, 4e6, CAP, COIN)?.direction, "below");
  assert.equal(alertAt(0.004, 0.005, { ...CAP, coins: 1, marketCap: false }, COIN)?.unit, "price_usd");
  assert.equal(alertAt(0.004, 0.005, { ...CAP, dollar: false, coins: 1, marketCap: false }, COIN)?.unit, "price_quote");
  for (const value of [4e6, 0, -1, NaN, Infinity]) assert.equal(alertAt(value, 4e6, CAP, COIN), null, String(value));
  const small = alertAt(0.000000012345, 1, { ...CAP, coins: 1, marketCap: false }, COIN)!.level;
  assert.ok(/^0\.\d+$/.test(small) && Number(small) > 0, "plain digits, no exponent");
});

test("a set line keeps the price it waits for on every scale", () => {
  assert.equal(alertValue(alert(), CAP), 5e6);
  assert.equal(alertValue(alert(), { ...CAP, coins: 900_000_000 }), 4.5e6, "burned coins lower the cap of the same price");
  assert.equal(alertValue(alert(), { ...CAP, coins: 1, marketCap: false }), 0.005);
  assert.equal(alertValue(alert(), { ...CAP, dollar: false, coins: 1, marketCap: false }), 0.0025, "in SUI");
  assert.equal(alertValue(alert({ unit: "price_quote", level: "0.002", coin_count: "1" }), CAP), 4e6);
});

test("it is said as it was set", () => {
  assert.equal(alertLevelText({ unit: "market_cap_usd", level: "4800000" }, "SUI"), "$4.8M");
  assert.match(alertLevelText({ unit: "price_quote", level: "0.0021" }, "SUI"), /^0\.0021 SUI$/);
});

test("a price meets a line from its own side only", () => {
  const above = alert(), below = alert({ direction: "below" });
  assert.deepEqual([crosses(above, 5, 4, 5), crosses(above, 5, 4, 4.9), crosses(above, 5, 5, 6), crosses(above, 5, 6, 4)], [true, false, false, false]);
  assert.deepEqual([crosses(below, 5, 6, 5), crosses(below, 5, 4, 6), crosses(below, 5, 6, 3)], [true, false, true]);
});

test("each crossing is news once, and an alert set again is another one", () => {
  const list = { alerts: [alert({ alert_id: "late", reached_ms: 20 }), alert({ alert_id: "early", reached_ms: 10 }), alert({ alert_id: "waits" }), alert({ alert_id: "old", reached_ms: 5, seen: true })], up_to_date: true };
  assert.deepEqual(unseenAlerts(list).map(({ alert_id }) => alert_id), ["early", "late"]);
  assert.deepEqual(unseenAlerts(withSeen(list, [{ alert_id: "early", set_no: "1" }, { alert_id: "late", set_no: "0" }])).map(({ alert_id }) => alert_id), ["late"]);
  assert.deepEqual(withAlert(list, alert({ alert_id: "late", set_no: "2" })).alerts.map(({ alert_id }) => alert_id), ["late", "early", "waits", "old"], "moved in its place");
  assert.equal(withAlert(list, alert({ alert_id: "new" })).alerts[0]!.alert_id, "new");
  assert.deepEqual(withoutAlert(list, "late").alerts.filter(waits).map(({ alert_id }) => alert_id), ["waits"]);
});
