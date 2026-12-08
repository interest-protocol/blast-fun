import assert from "node:assert/strict";
import test from "node:test";

import { hasDexVolumeRead } from "./dex-volume.ts";

test("the DEX count opens no connection when there is nothing to count", () => {
  const bounds = { dexClockMs: 1_800_000_000_000, marketCheckpoint: 50 } as Parameters<typeof hasDexVolumeRead>[2];
  const coin = { coin_type: "0x1::coin::COIN", tracked_pool_only: false };
  const kinds = ["trade_buy", "trade_sell"];
  assert.equal(hasDexVolumeRead([], "1h", bounds, kinds), false, "no eligible DEX coins");
  assert.equal(hasDexVolumeRead([coin], "1h", { ...bounds, dexClockMs: undefined }, kinds), false, "no DEX clock");
  assert.equal(hasDexVolumeRead([coin], "1h", bounds, kinds), true);
});
