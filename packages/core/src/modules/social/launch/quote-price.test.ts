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

test("a doubling halves the suggested coin count, a dip cannot double it, and neither changes the minimum", () => {
  for (const [spot, rate, target] of [["2", "2", 1500], ["0.5", "1", 3000]] as const) {
    const prices = poolLaunchPrices(history(spot));
    assert.deepEqual(prices, { rate, floorRate: "1" });
    assert.equal(launchDefaultAmounts(one, Number(prices?.rate))?.graduation_target, target);
  }
  assert.deepEqual(poolLaunchPrices(history("0.5", 35)), { rate: "1", floorRate: "1" });
  assert.deepEqual(poolLaunchPrices(history("0.5", 36)), { rate: "0.75", floorRate: "0.75" });
  assert.deepEqual(poolLaunchPrices(history("0.5", 37)), { rate: "0.5", floorRate: "0.5" });
});

test("clip the opening mark to the cutoff and weight elapsed time, preserving tiny decimals", () => {
  const h = history("0.00000000265", 36);
  const points = h.points.map(([at, usd]) => [at === 96 * HOUR ? at - 1 : at, usd === "1" ? "0.00000000267" : usd] as const);
  assert.deepEqual(poolLaunchPrices({ ...h, points }), { rate: "0.00000000266", floorRate: "0.00000000266" });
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
