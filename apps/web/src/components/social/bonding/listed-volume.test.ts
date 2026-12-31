import assert from "node:assert/strict";
import test from "node:test";
import { newestAnswer } from "#web/lib/newest-answer.ts";
import { listedPoolDay } from "./listed-volume.ts";

const end = 1_798_595_400_000;
const step = 300_000;
const bucket = (back: number, volumeUsd: string | null, buys = 1, sells = 2) =>
  ({ bucketStart: end - back * step, volumeUsd, buys, sells });
const cetus = { timestampMs: end + 100, candles: [bucket(289, "999"), bucket(288, "0.1"), bucket(1, "0.2"), bucket(0, "999")] };
const bluefin = { timestampMs: end + step + 1, candles: [bucket(290, "999"), bucket(2, "50", 5, 2), bucket(0, "888")] };

test("the two SUI pools use the same completed 24 hours, exclude open candles and preserve sparse minutes", () => {
  const day = listedPoolDay([cetus, bluefin]);
  assert.deepEqual(day, { to: end, usd: "50.3", partial: false, buys: 7, sells: 6 });
  assert.deepEqual(listedPoolDay([bluefin, cetus]), day);
});

test("unpriced candles still count but their dollars are never a complete sum", () => {
  const unpriced = { ...cetus, candles: [bucket(288, null)] };
  assert.deepEqual(listedPoolDay([cetus, unpriced]), { to: end, usd: "0.3", partial: true, buys: 3, sells: 6 });
  assert.deepEqual(listedPoolDay([unpriced]), { to: end, usd: null, partial: true, buys: 1, sells: 2 });
});

test("missing pools, pages short of the day boundary and empty windows cannot stand for a full day", () => {
  assert.equal(listedPoolDay([]), null);
  assert.equal(listedPoolDay([cetus, null]), null);
  assert.equal(listedPoolDay([cetus, { ...bluefin, candles: [bucket(287, "200")] }]), null);
  assert.equal(listedPoolDay([{ ...cetus, candles: [bucket(289, "10"), bucket(0, "50")] }]), null);
});

test("SUI's volume keeps the later close: an older or missing answer never replaces it", () => {
  const late = listedPoolDay([cetus, bluefin]);
  const earlier = listedPoolDay([{ ...cetus, timestampMs: end - 1, candles: [bucket(290, "1"), bucket(2, "7")] }, { ...bluefin, timestampMs: end - 1 }]);
  assert.ok(late && earlier && earlier.to < late.to);
  const kept = (held: typeof late | null, next: typeof late | null) => newestAnswer(held, next, (day) => day.to);
  assert.equal(kept(late, earlier), late);
  assert.equal(kept(late, null), late);
  assert.equal(kept(earlier, late), late);
});
