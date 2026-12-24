import assert from "node:assert/strict";
import test from "node:test";
import { volumeWindowStartMs } from "@blast/core/modules/social/contracts/home.ts";

import { hasDexVolumeRead } from "./dex-volume.ts";

test("the DEX count opens no connection when there is nothing to count", () => {
  const bounds = { dexClockMs: 1_800_000_000_000, marketCheckpoint: 50 } as Parameters<typeof hasDexVolumeRead>[2];
  const coin = { coin_type: "0x1::coin::COIN", tracked_pool_only: false };
  const kinds = ["trade_buy", "trade_sell"];
  assert.equal(hasDexVolumeRead([], "1h", bounds, kinds), false, "no eligible DEX coins");
  assert.equal(hasDexVolumeRead([coin], "1h", { ...bounds, dexClockMs: undefined }, kinds), false, "no DEX clock");
  assert.equal(hasDexVolumeRead([coin], "1h", bounds, kinds), true);
});

test("a DEX window starts where blast-infra counts it: 1h and 24h on the same whole minute as before, 1m on its first 10 s slice", () => {
  const toMs = 1_000_065_432;
  // 1h and 24h, which production already asks for, keep their whole-minute start; 5m and 6h follow the same rule.
  assert.deepEqual((["5m", "1h", "6h", "24h"] as const).map((window) => volumeWindowStartMs(toMs, window)), [999_780_000, 996_480_000, 978_480_000, 913_680_000]);
  // 1m: the first slice whose slice_ms + 60 s is still after the clock.
  assert.equal(volumeWindowStartMs(toMs, "1m"), 1_000_010_000);
  // On a slice boundary, the slice that ends exactly at the clock has left the window.
  assert.equal(volumeWindowStartMs(1_000_060_000, "1m"), 1_000_010_000);
});

