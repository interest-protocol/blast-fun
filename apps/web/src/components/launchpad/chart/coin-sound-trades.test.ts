import assert from "node:assert/strict";
import test from "node:test";
import type { MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { heardSwap, heardTrade, type SoundPage } from "./coin-sound-trades.ts";

const NOW = 1_800_000_000_000;
const [ME, OTHER_WALLET] = ["0xme", "0xother"];
const page: SoundPage = { coinType: "0x1::fluff::FLUFF", poolKey: "curve", quoteDecimals: 9, rate: "4", own: new Set([ME]) };

const frame = (trade: object = {}, rest: object = {}) => ({
  poolKey: "curve", checkpoint: 1, summary: null, ...rest,
  trade: { digest: "d1", cursor: "9:4:2:1", timestampMs: NOW, trader: OTHER_WALLET, side: "buy", kind: "buy", quoteAmount: 5_000_000_000n, price: "0.5", volumeUsd: null, ...trade },
}) as unknown as MarketTrade;

test("a live trade sounds with its dollar size; replayed, old, opening-round and the reader's own stay silent", () => {
  assert.deepEqual(heardTrade(frame(), page, NOW), { coin: page.coinType, digest: "d1", event: "9:4:2", pool: "curve", side: "buy", usd: 20, price: 0.5 });
  assert.equal(heardTrade(frame({ volumeUsd: "310.5" }), page, NOW)?.usd, 310.5);
  assert.equal(heardTrade(frame({}, { poolKey: "other" }), page, NOW)?.usd, null, "the page's rate prices one pool only");
  assert.ok(heardTrade(frame({}, { historical: true, unseen: true }), page, NOW), "live in a tab nobody looks at");
  const silent = [frame({}, { historical: true }), frame({ timestampMs: NOW - 600_000 }), frame({ kind: "opening_round_fill" }), frame({ trader: ME })];
  for (const quiet of silent) assert.equal(heardTrade(quiet, page, NOW), null);
});

test("a coin with many pools sounds for the ones the chart does not stream, once", () => {
  const swap = (change: object = {}) => ({
    digest: "d2", cursor: "9:4:2:0", timestamp_ms: NOW, venue: "cetus", pool_id: "0xp", sender: OTHER_WALLET, side: "sell", base_amount: "100", usd_value: "250", ...change,
  }) as unknown as MarketCoinSwap;
  assert.deepEqual(heardSwap(swap(), page, NOW), { coin: page.coinType, digest: "d2", event: "9:4:2", pool: "elsewhere", side: "sell", usd: 250, price: 2.5 });
  assert.deepEqual([heardSwap(swap({ usd_value: null }), page, NOW)?.usd, heardSwap(swap({ base_amount: "0" }), page, NOW)?.price], [null, null]);
  assert.equal(heardSwap(swap(), { ...page, poolKey: "cetus:0xp" }, NOW), null, "the charted pool already sounded");
  assert.equal(heardSwap(swap({ sender: ME }), page, NOW), null);
});
