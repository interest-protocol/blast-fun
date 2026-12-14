import assert from "node:assert/strict";
import test from "node:test";

import { frameHealth } from "./coin-checks.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";

const stats = (health: Partial<LiveCoinStats["health"]> | null): LiveCoinStats =>
  ({ health: health === null ? null : { top10Bps: null, devBps: null, devSold: null, sniperBps: null, insiderBps: null, bundledBps: null, curveBps: null, ...health } } as LiveCoinStats);

test("no frame and an empty health block both lay nothing over the read", () => {
  assert.deepEqual(frameHealth(null), {});
  assert.deepEqual(frameHealth(stats(null)), {});
});

// The whole point of the merge: a relay that sends no sniper figure must not turn the read's own
// shares into nothing. `null` is "not answered", never "zero".
test("a null share is left out, so it cannot overwrite a figure the read answered", () => {
  assert.deepEqual(frameHealth(stats({ top10Bps: null, sniperBps: null })), {});
  assert.deepEqual(frameHealth(stats({ top10Bps: 1_200, sniperBps: null })), { top10Bps: 1_200 });
});

// Zero is a figure. A coin whose snipers hold nothing is a fact worth drawing, and it must survive
// a merge written with `&&` on a number.
test("a share of zero is a share, and is carried", () => {
  assert.deepEqual(frameHealth(stats({ sniperBps: 0 })), { sniperBps: 0 });
});

test("every share the panel reads is carried, and curveBps is not among them", () => {
  const carried = frameHealth(stats({ top10Bps: 1_200, sniperBps: 250, insiderBps: 80, bundledBps: 40, curveBps: 9_000 }));
  assert.deepEqual(carried, { top10Bps: 1_200, sniperBps: 250, insiderBps: 80, bundledBps: 40 });
});

test("measured live shares and a creator sale supersede conflicting read flags", () => {
  const read = { noDev: true, top10Missing: true, sniperBps: 0 } as const;
  assert.deepEqual(frameHealth(stats({ devSold: true, devBps: 0, top10Bps: 4_500 }), read),
    { devSold: true, devBps: 0, top10Bps: 4_500, sniperBps: 0 });
  assert.deepEqual(frameHealth(stats({ devSold: false }), { devSold: true }), { devSold: false });
});
