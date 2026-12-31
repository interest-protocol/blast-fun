import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { candleGlide, glidedBar } from "./candle-glide.ts";
import type { Bar } from "./kline-model.ts";

const bar = (over: Partial<Bar> = {}): Bar => ({ timestamp: 60_000, open: 10, high: 12, low: 9, close: 11, volume: 5, turnover: 0, ...over }) as Bar;

/** A clock and a frame queue the test steps by hand. */
function stage(t: TestContext, { hidden = false, reduced = false, covered = false } = {}) {
  let now = 0;
  const frames = new Map<number, () => void>();
  let id = 0;
  t.mock.method(performance, "now", () => now);
  const globals = {
    document: { hidden }, window: { matchMedia: () => ({ matches: reduced }) },
    requestAnimationFrame: (run: () => void) => { frames.set(++id, run); return id; },
    cancelAnimationFrame: (frame: number) => { frames.delete(frame); },
  };
  for (const [name, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => before ? Object.defineProperty(globalThis, name, before) : Reflect.deleteProperty(globalThis, name));
  }
  const drawn: Bar[] = [];
  let settled = 0;
  const glide = candleGlide(shown => drawn.push(shown), () => { settled++; }, () => covered);
  return {
    glide, drawn, frames, settled: () => settled,
    step(ms: number) {
      now += ms;
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) run();
    },
  };
}

test("a candle on its way always holds its open and close between its high and low", () => {
  const from = bar();
  const to = bar({ close: 6, low: 6, volume: 8 });
  for (const share of [0, .1, .5, .9, 1]) {
    const shown = glidedBar(from, to, share);
    assert.ok(shown.low <= Math.min(shown.open, shown.close) && shown.high >= Math.max(shown.open, shown.close), String(share));
    assert.equal(shown.volume, 8, "the new volume shows at once");
  }
  assert.equal(glidedBar(from, to, 1), to);
});

test("a trade moves the last candle to its price, and one landing midway sets off from where it is", t => {
  const { glide, drawn, step, settled, frames } = stage(t);
  glide.to(bar({ close: 14, high: 14, volume: 6 }), bar());
  assert.equal(drawn.at(-1)!.close, 11);
  assert.equal(glide.arriving()?.high, 14, "what makes room for the candle does so from the first frame");
  step(100);
  const midway = drawn.at(-1)!.close;
  assert.ok(midway > 11 && midway < 14);
  const last = bar({ close: 8, high: 14, low: 8, volume: 7 });
  glide.to(last, bar({ close: 14, high: 14, volume: 6 }));
  assert.equal(drawn.at(-1)!.close, midway);
  step(1_000);
  assert.equal(drawn.at(-1), last, "it lands on the exact bar");
  assert.equal(glide.arriving(), null);
  assert.equal(frames.size, 0);
  assert.equal(settled(), 1);
});

test("a trade that opens a candle settles the one before it and grows the new one from its open", t => {
  const { glide, drawn, step } = stage(t);
  const closed = bar({ close: 14, high: 14, volume: 6 });
  glide.to(closed, bar());
  step(50);
  const next = bar({ timestamp: 120_000, open: 14, high: 16, low: 14, close: 16, volume: 1 });
  glide.to(next, closed);
  assert.equal(drawn.at(-2), closed);
  assert.deepEqual([drawn.at(-1)!.timestamp, drawn.at(-1)!.close], [120_000, 14]);
  step(1_000);
  assert.equal(drawn.at(-1), next);
});

test("a correction, a hidden tab, an open modal and Reduce Motion take the bar at once", async t => {
  await t.test("correction", t => {
    const { glide, drawn, frames } = stage(t);
    const corrected = bar({ close: 14, high: 14 });
    glide.to(corrected, bar());
    assert.deepEqual([drawn, frames.size], [[corrected], 0]);
  });
  for (const view of [{ hidden: true }, { covered: true }, { reduced: true }]) await t.test(Object.keys(view)[0], t => {
    const { glide, drawn, frames } = stage(t, view);
    const traded = bar({ close: 14, high: 14, volume: 6 });
    glide.to(traded, bar());
    assert.deepEqual([drawn, frames.size, glide.arriving()], [[traded], 0, null]);
  });
});

test("a candle still on its way lands on its trade before several newer bars are drawn", t => {
  const { glide, drawn, step, frames } = stage(t);
  const traded = bar({ close: 14, high: 14, volume: 6 });
  glide.to(traded, bar());
  step(50);
  glide.settle();
  assert.equal(drawn.at(-1), traded);
  assert.equal(frames.size, 0);
  glide.settle();
  assert.equal(drawn.filter(shown => shown === traded).length, 1, "a candle at rest is left alone");
});

test("trades that land every frame still move the candle", t => {
  const { glide, drawn, step } = stage(t);
  let before = bar();
  for (let trade = 1; trade <= 12; trade++) {
    const next = bar({ close: 20, high: 20, volume: 5 + trade });
    glide.to(next, before);
    before = next;
    step(16);
  }
  const closes = drawn.map(({ close }) => close);
  assert.ok(closes.at(-1)! > 18, `it is close to the price after 12 frames: ${closes.at(-1)}`);
  assert.deepEqual(closes, closes.toSorted((left, right) => left - right), "and never goes back");
});
