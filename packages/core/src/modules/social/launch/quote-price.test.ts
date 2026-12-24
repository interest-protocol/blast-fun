import assert from "node:assert/strict";
import test from "node:test";
import { listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import { createQuotes } from "../contracts/create.ts";
import type { SocialPriceHistory } from "../contracts/prices.ts";
import { launchPriceSource, poolLaunchPrices } from "./quote-price.ts";

const HOUR = 3_600_000;
const solo = listedType("SOLO");

function history(spot: string, lastHours = 2): SocialPriceHistory {
  const points = Array.from({ length: 169 }, (_, i) =>
    [i * HOUR, i < 96 ? "10" : i < 168 - lastHours ? "1" : spot] as const);
  return { coin_type: solo, presale_id: null, tier: "1h", from_ms: 0, points, price_usd: spot,
    price_as_of_ms: 168 * HOUR, price_24h_usd: null, day_open_usd: null, day_open_ms: null, change_24h_bps: null };
}

test("launch pricing follows each coin's listed price source, and test SUI is priced as SUI", () => {
  const sources = Object.fromEntries(createQuotes().map(q => [q.symbol, launchPriceSource(q.quote_type)]));
  assert.deepEqual(sources, { SUI: "pyth", USDC: "par", BUCK: "par", BROOK: "pyth",
    vaultBTC: "pyth", TEST_SUI: "pyth", LEAF: "pool", CENT: "pool", OLDIE: "pool", SOLO: "pool" });
});

test("defaults follow the live pool price while a short wick cannot move the floor", () => {
  for (const spot of ["1.5", "0.5"] as const) {
    assert.deepEqual(poolLaunchPrices(history(spot)), { rate: spot, floorRate: "1" });
  }
  assert.deepEqual(poolLaunchPrices(history("0.5", 36)), { rate: "0.5", floorRate: "0.75" });
  assert.deepEqual(poolLaunchPrices(history("0.5", 37)), { rate: "0.5", floorRate: "0.5" });
});

test("clip the opening mark to the cutoff and weight elapsed time, preserving tiny decimals", () => {
  const h = history("0.00000000265", 36);
  const points = h.points.map(([at, usd]) => [at === 96 * HOUR ? at - 1 : at, usd === "1" ? "0.00000000267" : usd] as const);
  assert.deepEqual(poolLaunchPrices({ ...h, points }), { rate: "0.00000000265", floorRate: "0.00000000266" });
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
