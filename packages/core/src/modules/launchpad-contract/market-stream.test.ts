import assert from "node:assert/strict";
import { test } from "node:test";

import { homeLaneStatOf } from "../social/contracts/home-lanes-wire.ts";
import { coinStatsFrameSchema, frameDayChange } from "./market-stream.ts";

/** The reader's own `ws_coin_stats` example, verbatim from blast-infra docs/api.md. */
const READER_EXAMPLE = String.raw`
{
  "type": "coin_stats",
  "cursor": "326274009:3:4294967295:2",
  "checkpoint": 326274009,
  "timestamp_ms": 1790235061218,
  "coin": "0x3f1e8b2c3f1e8b2c3f1e8b2c3f1e8b2c3f1e8b2c3f1e8b2c3f1e8b2c3f1e8b2c::froggy::FROGGY",
  "pool_key": "blast_curve:0xa1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4",
  "lifecycle": "live",
  "price": "0.002528735632183908045977011494252873",
  "market_cap": "2528730574712",
  "market": null,
  "quote_usd": null,
  "quote_decimals": "9",
  "window_24h": null,
  "volume_24h": {
    "usd": "0",
    "usd_complete": true
  },
  "holders": 211,
  "progress_bps": 866,
  "liquidity_quote": "260000000000",
  "windows": {
    "5m": {
      "volume_quote": "12000000000",
      "volume_usd": "41.4252",
      "buys": 3,
      "sells": 1,
      "trades": 4,
      "net_quote_flow": "8000000000",
      "buyers": 3,
      "sellers": 1,
      "buy_quote": "10000000000",
      "sell_quote": "2000000000",
      "change_bps": "412"
    },
    "1h": {
      "volume_quote": "52000000000",
      "volume_usd": "179.5092",
      "buys": 14,
      "sells": 4,
      "trades": 18,
      "net_quote_flow": "40000000000",
      "buyers": 11,
      "sellers": 4,
      "buy_quote": "46000000000",
      "sell_quote": "6000000000",
      "change_bps": "1630"
    },
    "6h": {
      "volume_quote": "260000000000",
      "volume_usd": "897.546",
      "buys": 61,
      "sells": 9,
      "trades": 70,
      "net_quote_flow": "236000000000",
      "buyers": 48,
      "sellers": 9,
      "buy_quote": "248000000000",
      "sell_quote": "12000000000",
      "change_bps": null
    },
    "24h": {
      "volume_quote": "260000000000",
      "volume_usd": "897.546",
      "buys": 61,
      "sells": 9,
      "trades": 70,
      "net_quote_flow": "236000000000",
      "buyers": 48,
      "sellers": 9,
      "buy_quote": "248000000000",
      "sell_quote": "12000000000",
      "change_bps": null
    }
  },
  "health": {
    "holders": 211,
    "top10_bps": "1873",
    "dev_bps": "412",
    "dev_sold": false,
    "sniper_bps": "655",
    "reserves": [
      {
        "label": "curve",
        "bps": "7206"
      }
    ]
  },
  "provenance": {
    "network": "mainnet",
    "deployment_fingerprint": "5d2f2a4be1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c",
    "checkpoint": 326274009,
    "timestamp_ms": 1790235061218,
    "observed_ms": 1790235061630,
    "lag_ms": 412
  }
}
`;

test("the reader's coin_stats example parses, with its health shares as numbers", () => {
  const frame = coinStatsFrameSchema.parse(JSON.parse(READER_EXAMPLE));
  assert.deepEqual(frame.health, { holders: 211, top10_bps: 1873, dev_bps: 412, dev_sold: false, sniper_bps: 655, reserves: [{ label: "curve", bps: 7206 }] });
  assert.deepEqual(frame.windows?.["5m"], {
    volume_quote: "12000000000", volume_usd: "41.4252", buys: 3, sells: 1, trades: 4, net_quote_flow: "8000000000",
    buyers: 3, sellers: 1, buy_quote: "10000000000", sell_quote: "2000000000", change_bps: "412",
  });
  assert.deepEqual(homeLaneStatOf(frame).w, { "5m": ["41.42", 412], "1h": ["179.50", 1630], "6h": ["897.54", null], "24h": ["897.54", null] });
});

test("health.top25_bps (blast-infra#379) parses as a number, and a bad one drops alone, never the block", () => {
  const example = JSON.parse(READER_EXAMPLE);
  const withTop25 = (top25_bps: unknown) => coinStatsFrameSchema.parse({ ...example, health: { ...example.health, top25_bps } }).health;
  assert.deepEqual(withTop25("3120"), { holders: 211, top10_bps: 1873, top25_bps: 3120, dev_bps: 412, dev_sold: false, sniper_bps: 655, reserves: [{ label: "curve", bps: 7206 }] });
  assert.equal(withTop25(null)?.top25_bps, null);
  for (const bad of ["10001", "-1", "31.2", 3120]) {
    const health = withTop25(bad);
    assert.equal(health?.top25_bps, undefined, String(bad));
    assert.deepEqual([health?.top10_bps, health?.dev_bps, health?.holders], [1873, 412, 211], `${String(bad)}: the older fields stand`);
  }
  assert.equal("top25_bps" in coinStatsFrameSchema.parse(example).health!, false, "a writer before the field: nothing to show");
});

test("a windows or health block that does not parse drops alone, never the frame", () => {
  const example = JSON.parse(READER_EXAMPLE);
  const frame = coinStatsFrameSchema.parse({ ...example, windows: { "5m": { buys: "three" } }, health: { top10_bps: "10001" } });
  assert.equal(frame.windows, undefined);
  assert.equal(frame.health, undefined);
  assert.equal(frame.holders, 211);
  assert.equal(coinStatsFrameSchema.parse({ ...example, health: { top10_bps: "-1" } }).health, undefined);
  assert.equal(coinStatsFrameSchema.parse({ ...example, health: { dev_bps: "4.5" } }).health, undefined);
  assert.equal(coinStatsFrameSchema.parse({ ...example, health: null }).health, null);
});

test("a day's move is the day window's own, unknown included; the market comparison stands in only for a frame without it", () => {
  const market = { change_24h_bps: "5000" };
  assert.equal(frameDayChange({ market, windows: { "24h": { change_bps: "-2500" } } }), "-2500", "they can have opposite signs");
  assert.equal(frameDayChange({ market, windows: { "24h": { change_bps: null } } }), null);
  assert.equal(frameDayChange({ market, windows: { "24h": null } }), null, "no day window to speak of");
  assert.equal(frameDayChange({ market, windows: { "24h": { buys: 1 } } }), "5000");
  assert.equal(frameDayChange({ market, windows: null }), "5000");
  assert.equal(frameDayChange({ market: null, windows: undefined }), undefined);
});

test("the dollars of each side and the trades without a price reach every reader, in a window, its minutes and its slices", () => {
  const example = JSON.parse(READER_EXAMPLE) as Record<string, unknown>;
  const bucket = { volume_usd: "100", buys: 2, sells: 0, trades: 2, unpriced: 1 };
  const window = { ...bucket, buy_usd: null, sell_usd: "0" };
  const read = (windows: object) => coinStatsFrameSchema.parse({ ...example, windows }).windows!;
  const minutes = [{ minute_ms: 1790235060000, ...bucket }], slices = [{ slice_ms: 1790235060000, ...bucket }];
  assert.deepEqual(read({ "5m": { ...window, minutes }, "1m": { ...window, slices } }), { "5m": { ...window, minutes }, "1m": { ...window, slices } });
  const { unpriced, ...older } = bucket;
  assert.equal(unpriced, 1);
  assert.deepEqual(read({ "5m": { ...older, minutes: [{ minute_ms: 1, ...older }] } })["5m"], { ...older, minutes: [{ minute_ms: 1, ...older }] }, "an older server's silence stays unknown");
  assert.deepEqual(read({ "5m": { ...older, minutes: [{ minute_ms: 1, ...older, unpriced: "one" }] } })["5m"]?.minutes, [{ minute_ms: 1, ...older, unpriced: undefined }], "a count that does not parse costs no minute");
  assert.equal(read({ "5m": { ...window, volume_usd: null, change_bps: null } })["5m"]?.volume_usd, null, "a total with an unpriced trade in it can be null");
});
