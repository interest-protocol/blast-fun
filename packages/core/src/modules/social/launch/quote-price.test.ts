import assert from "node:assert/strict";
import test from "node:test";
import { CREATE_QUOTES } from "../contracts/create.ts";
import type { SocialPriceHistory } from "../contracts/prices.ts";
import { launchPriceSource, poolLaunchPrices } from "./quote-price.ts";
import { launchDefaultAmounts } from "./model.ts";

const HOUR = 3_600_000;
const one = CREATE_QUOTES.find(q => q.symbol === "ONE")!.quote_type;

function history(spot: string, lastHours = 2): SocialPriceHistory {
  const points = Array.from({ length: 169 }, (_, i) =>
    [i * HOUR, i < 96 ? "10" : i < 168 - lastHours ? "1" : spot] as const);
  return { coin_type: one, presale_id: null, tier: "1h", from_ms: 0, points, price_usd: spot,
    price_as_of_ms: 168 * HOUR, price_24h_usd: null, day_open_usd: null, day_open_ms: null, change_24h_bps: null };
}

test("launch pricing follows canonical coin types, including test SUI and the four pool pins", () => {
  const sources = Object.fromEntries(CREATE_QUOTES.map(q => [q.symbol, launchPriceSource(q.quote_type)]));
  assert.deepEqual(sources, { SUI: "pyth", USDC: "par", USDsui: "par", WAL: "pyth", DEEP: "pyth",
    hashiBTC: "pyth", TEST_SUI: "pyth", LOFI: "pool", BLUB: "pool", MANIFEST: "pool", ONE: "pool" });
});

test("a short wick changes sizing only on the upside and cannot change the floor or discount", () => {
  for (const [spot, rate, target] of [["1.5", "1.5", 1900], ["0.5", "1", 2850]] as const) {
    const prices = poolLaunchPrices(history(spot));
    assert.deepEqual(prices, { rate, floorRate: "1", discountPct: 5 });
    assert.equal(launchDefaultAmounts(one, Number(prices?.rate), prices?.discountPct)?.graduation_target, target);
  }
  assert.deepEqual(poolLaunchPrices(history("0.5", 35)), { rate: "1", floorRate: "1", discountPct: 5 });
  assert.deepEqual(poolLaunchPrices(history("0.5", 36)), { rate: "0.75", floorRate: "0.75", discountPct: 5 });
  assert.deepEqual(poolLaunchPrices(history("0.5", 37)), { rate: "0.5", floorRate: "0.5", discountPct: 5 });
});

test("clip the opening mark to the cutoff and weight elapsed time, preserving tiny decimals", () => {
  const h = history("0.00000000265", 36);
  const points = h.points.map(([at, usd]) => [at === 96 * HOUR ? at - 1 : at, usd === "1" ? "0.00000000267" : usd] as const);
  assert.deepEqual(poolLaunchPrices({ ...h, points }), { rate: "0.00000000266", floorRate: "0.00000000266", discountPct: 5 });
});

test("partial or broken history never falls back to the last trade", () => {
  const h = history("2");
  for (const points of [[], h.points.slice(97), h.points.slice(0, -1), h.points.filter(([at]) => at < 120 * HOUR || at > 125 * HOUR)]) {
    assert.equal(poolLaunchPrices({ ...h, points }), null);
  }
  assert.equal(poolLaunchPrices({ ...h, points: h.points.with(96, [96 * HOUR, "0"]) }), null);
  assert.equal(poolLaunchPrices({ ...h, price_usd: null }), null);
  assert.equal(poolLaunchPrices({ ...h, price_usd: "0" }), null);
});

test("four hourly spikes cannot raise the buffer, five of 49 uncovered returns can", () => {
  assert.equal(poolLaunchPrices(history("3", 3))?.discountPct, 5);
  assert.equal(poolLaunchPrices(history("3", 4))?.discountPct, 40);
  assert.equal(poolLaunchPrices(history("0.1", 12))?.discountPct, 5);
});

test("each tier uses the same curve and protects against a sustained upside move", () => {
  for (const [spot, discount, usd] of [["1.05", 5, 2850], ["1.10", 15, 2550], ["1.2", 30, 2100], ["1.5", 40, 1800], ["3", 40, 1800]] as const) {
    const prices = poolLaunchPrices(history(spot, 10))!;
    assert.equal(prices.discountPct, discount);
    const amounts = launchDefaultAmounts(one, Number(prices.rate), prices.discountPct)!;
    assert.ok(Math.abs(amounts.graduation_target * Number(spot) - usd) < 8);
    assert.ok(Math.abs(amounts.virtual_quote / amounts.graduation_target - 6 / 17) < 0.001);
  }
  for (const q of CREATE_QUOTES.filter(q => launchPriceSource(q.quote_type) !== "pool")) {
    assert.deepEqual(launchDefaultAmounts(q.quote_type, 1, 40), launchDefaultAmounts(q.quote_type, 1));
  }
});

test("the 24h return uses elapsed time and compares exact decimals on the tier boundary", () => {
  const h = history("1", 0);
  const pivot = 164 * HOUR;
  const points = h.points.map(([at]) => [at, at < pivot ? "0.0000000019" : "0.000000002"] as const);
  assert.equal(poolLaunchPrices({ ...h, points })?.discountPct, 5);
  const above = points.map(([at, usd]) => [at, at < pivot ? usd : "0.0000000020000000000000000001"] as const);
  assert.equal(poolLaunchPrices({ ...h, points: above })?.discountPct, 15);
  assert.equal(poolLaunchPrices({ ...h, points: above.map(([at, usd]) => [at === pivot ? at + 1 : at, usd]) })?.discountPct, 5);
});
