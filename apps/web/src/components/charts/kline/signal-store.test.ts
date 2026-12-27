import assert from "node:assert/strict";
import test from "node:test";
import { createSignalStore } from "./signal-store.ts";
import type { SignalMark } from "./trader-marks.ts";

test("a trade's card follows its figures when its marker has not moved", () => {
  const mark = (usd: number, cap: string, coinType?: string): SignalMark =>
    ({ x: 1, y: 2, bucket: 0, side: "buy", fills: [{ side: "buy", group: "Whale", timestampMs: 1, detail: { usd, quote: { amount: "10", symbol: "SUI", coinType }, cap } }] }) as unknown as SignalMark;
  const store = createSignalStore();
  let told = 0;
  store.subscribe(() => { told += 1; });
  store.publish([mark(20, "$2K")]);
  store.publish([mark(20, "$2K")]);
  assert.equal(told, 1, "the same contents redraw nothing");
  store.publish([mark(12, "$1.2K")]);
  assert.equal(told, 2);
  assert.equal(store.getSnapshot()[0]!.fills[0]!.detail?.usd, 12);
  store.publish([mark(12, "$1.2K", "0x2::sui::SUI")]);
  assert.equal(told, 3, "the coin's logo can be drawn now");
});
