import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { PressureBar } from "./CoinPageParts.tsx";
import { PRESSURE_SERVES_MS } from "./coin-market-facts.ts";
import { listedPressure, poolPressureSwaps } from "./listed-pressure.ts";

const day = { scope: "cetus_bluefin", count: 40, sides: { buys: 30, sells: 10 }, to_ms: 100, market_checkpoint: 7 } as const;
const priced = [
  { side: "sell", sender: "0x1", timestamp_ms: 102, usd_value: "10" },
  { side: "buy", sender: "0x2", timestamp_ms: 101, usd_value: "30" },
] as const;

test("a listed coin with no dollar split can show classified DEX counts, never wallets or inferred dollars", () => {
  const pressure = listedPressure(day, [], true, 105);
  assert.deepEqual(pressure, { buys: 30, sells: 10, window: "24h" });
  const doc = new JSDOM(renderToStaticMarkup(<PressureBar pressure={pressure} />)).window.document;
  assert.match(doc.body.textContent ?? "", /30 buys.*24h.*10 sells/);
  assert.doesNotMatch(doc.body.textContent ?? "", /\$|wallet|Net/);
  assert.equal(doc.querySelector("svg")?.getAttribute("aria-label"), "Buying 75% of trades, selling 25%");
  assert.equal(doc.querySelector("rect")?.getAttribute("width"), "75");
});

test("stale or absent classifications fall back to the current uninterrupted trades with their own window", () => {
  const dollars = { bought: 30, sold: 10, buyers: 1, sellers: 1, unpriced: 0, window: "last 2 trades" };
  assert.deepEqual(listedPressure(day, priced, true, 101 + PRESSURE_SERVES_MS), dollars);
  assert.deepEqual(listedPressure({ ...day, sides: undefined }, priced, false, 105), dollars);
  assert.equal(listedPressure(undefined, priced, false, 103 + PRESSURE_SERVES_MS), null);
  assert.equal(listedPressure({ ...day, count: 0, sides: { buys: 0, sells: 0 } }, [], false, 105), null);
});

test("SUI pool rows preserve direction even with an unpriced sell, and a missing side suppresses the split", () => {
  const sell = { kind: "venue_sell", actor: "0x1", checkpoint: 2, timestampMs: 120 } as const;
  const buy = { kind: "venue_buy", actor: "0x2", checkpoint: 1, timestampMs: 110, volumeUsd: "20" } as const;
  const swaps = poolPressureSwaps([sell, buy, buy]);
  assert.deepEqual(listedPressure(undefined, swaps, false, 125), { buys: 2, sells: 1, window: "last 3 trades" });
  assert.deepEqual(poolPressureSwaps([{ ...sell, kind: "unrecognized" }, buy]), []);
  assert.deepEqual(listedPressure(undefined, [priced[0]], true, 125),
    { bought: 0, sold: 10, buyers: 0, sellers: 1, unpriced: 0, window: "last trade" });
});

test("a classified day yields to a newer swap even in the same millisecond, until the read covers it", () => {
  const swaps = [
    { ...priced[0], cursor: "8:0:1:0", timestamp_ms: 100 },
    { ...priced[1], cursor: "7:1:1:0", timestamp_ms: 100 },
  ];
  const recent = { bought: 30, sold: 10, buyers: 1, sellers: 1, unpriced: 0, window: "last 2 trades" };
  assert.deepEqual(listedPressure(day, swaps, true, 105), recent);
  assert.deepEqual(listedPressure(day, swaps, false, 110), recent);
  assert.deepEqual(listedPressure({ ...day, market_checkpoint: 8, count: 41, sides: { buys: 30, sells: 11 } }, swaps, true, 111),
    { buys: 30, sells: 11, window: "24h" });
  const pool = poolPressureSwaps([{ kind: "venue_sell", actor: "0x1", timestampMs: 100, checkpoint: 8, volumeUsd: "10" }]);
  assert.equal(listedPressure(day, pool, false, 105)?.window, "last trade");
  assert.equal(listedPressure(day, priced, true, 105)?.window, "last 2 trades");
});
