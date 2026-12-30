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
  const dollars = { bought: 30, sold: 10, buyers: 1, sellers: 1, unpriced: 0, window: "last 2 trades", lastTrade: { at: 102, live: false } };
  assert.deepEqual(listedPressure(day, priced, true, 101 + PRESSURE_SERVES_MS), { ...dollars, lastTrade: { at: 102, live: true } });
  assert.deepEqual(listedPressure({ ...day, sides: undefined }, priced, false, 105), dollars);
  assert.deepEqual(listedPressure(undefined, priced, false, 103 + PRESSURE_SERVES_MS), dollars);
  assert.equal(listedPressure({ ...day, count: 0, sides: { buys: 0, sells: 0 } }, [], false, 105), null);
});

test("SUI pool rows preserve direction even with an unpriced sell, and a missing side suppresses the split", () => {
  const sell = { kind: "venue_sell", actor: "0x1", checkpoint: 2, timestampMs: 120 } as const;
  const buy = { kind: "venue_buy", actor: "0x2", checkpoint: 1, timestampMs: 110, volumeUsd: "20" } as const;
  const swaps = poolPressureSwaps([sell, buy, buy]);
  assert.deepEqual(listedPressure(undefined, swaps, false, 125), { buys: 2, sells: 1, window: "last 3 trades", lastTrade: { at: 120, live: false } });
  assert.deepEqual(poolPressureSwaps([{ ...sell, kind: "unrecognized" }, buy]), []);
  assert.deepEqual(listedPressure(undefined, [priced[0]], true, 125),
    { bought: 0, sold: 10, buyers: 0, sellers: 1, unpriced: 0, window: "last trade", lastTrade: { at: 102, live: true } });
});

test("a classified day yields to a newer swap even in the same millisecond, until the read covers it", () => {
  const swaps = [
    { ...priced[0], cursor: "8:0:1:0", timestamp_ms: 100 },
    { ...priced[1], cursor: "7:1:1:0", timestamp_ms: 100 },
  ];
  const recent = { bought: 30, sold: 10, buyers: 1, sellers: 1, unpriced: 0, window: "last 2 trades" };
  assert.deepEqual(listedPressure(day, swaps, true, 105), { ...recent, lastTrade: { at: 100, live: true } });
  assert.deepEqual(listedPressure(day, swaps, false, 110), { ...recent, lastTrade: { at: 100, live: false } });
  assert.deepEqual(listedPressure({ ...day, market_checkpoint: 8, count: 41, sides: { buys: 30, sells: 11 } }, swaps, true, 111),
    { buys: 30, sells: 11, window: "24h" });
  const pool = poolPressureSwaps([{ kind: "venue_sell", actor: "0x1", timestampMs: 100, checkpoint: 8, volumeUsd: "10" }]);
  assert.equal(listedPressure(day, pool, false, 105)?.window, "last trade");
  assert.equal(listedPressure(day, priced, true, 105)?.window, "last 2 trades");
});

test("a quiet reload shows the newest 20 trades with their own time, even with a tracked day", () => {
  const at = Date.UTC(2026, 11, 30, 8);
  const rows = Array.from({ length: 21 }, (_, i) => ({ ...priced[i % 2]!, timestamp_ms: at - i * 1000 }));
  for (const age of [PRESSURE_SERVES_MS, PRESSURE_SERVES_MS + 1, 86_400_000]) {
    const sample = listedPressure(day, rows, false, at + age, { buys: 901, sells: 800 });
    assert.deepEqual(sample, { bought: 300, sold: 100, buyers: 1, sellers: 1, unpriced: 0, window: "last 20 trades", lastTrade: { at, live: false } });
    const doc = new JSDOM(renderToStaticMarkup(<PressureBar pressure={sample} />)).window.document;
    assert.equal(doc.querySelector("time")?.dateTime, new Date(at).toISOString());
    assert.match(doc.querySelector("time")?.closest("button")?.getAttribute("aria-label") ?? "", /last trade time.*08:00:00 UTC/i);
    assert.match(doc.body.textContent ?? "", /Net \+\$200 · last 20 trades/);
  }
  assert.equal(listedPressure(day, [], false, at), null);
});

test("a missing trade time never borrows the age of an older trade", () => {
  const single = listedPressure(undefined, [{ ...priced[0], timestamp_ms: 0 }], false, Date.now());
  assert.match(renderToStaticMarkup(<PressureBar pressure={single} />), /last trade · Time unavailable/);
  for (const timestamp_ms of [NaN, 0, Infinity]) {
    const sample = listedPressure(undefined, [{ ...priced[0], timestamp_ms }, priced[1]], false, Date.now());
    const doc = new JSDOM(renderToStaticMarkup(<PressureBar pressure={sample} />)).window.document;
    assert.equal(doc.querySelector("time"), null);
    assert.match(doc.body.textContent ?? "", /last 2 trades.*time unavailable/i);
  }
});

test("an anonymous pool trade keeps its classified amount without inventing wallets", () => {
  const rows = poolPressureSwaps([
    { kind: "venue_buy", actor: "0x1", checkpoint: 2, timestampMs: 120, volumeUsd: "30" },
    { kind: "venue_sell", actor: null, checkpoint: 1, timestampMs: 110, volumeUsd: "10" },
  ]);
  assert.deepEqual(listedPressure(undefined, rows, false, 130), {
    bought: 30, sold: 10, buyers: 1, sellers: null, unpriced: 0, window: "last 2 trades", lastTrade: { at: 120, live: false },
  });
});
