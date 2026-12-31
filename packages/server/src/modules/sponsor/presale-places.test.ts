import assert from "node:assert/strict";
import test from "node:test";

import { presalePlacesOf, sendingPlaces } from "./presale-places.ts";

test("on a server of any size, trades keep three in eight of the sending places, and presale work leaves a quarter of all", () => {
  assert.deepEqual(presalePlacesOf(64, 12), { sends: { atOnce: 12, held: 20 }, preparations: { atOnce: 8, held: 12 } });
  assert.deepEqual(presalePlacesOf(32, 12), { sends: { atOnce: 6, held: 10 }, preparations: { atOnce: 4, held: 6 } });
  for (let ordinary = 8; ordinary <= 256; ordinary += 1) {
    const { sends, preparations } = presalePlacesOf(ordinary, 64);
    assert.ok(sends.atOnce <= sends.held && preparations.atOnce <= preparations.held, `${ordinary}`);
    assert.ok(sendingPlaces(ordinary) - sends.held >= Math.floor((sendingPlaces(ordinary) * 3) / 8), `${ordinary}`);
    // Building a buy takes an eighth, and half as many wait for it (`private-admission.ts`).
    const building = Math.max(1, Math.floor(ordinary / 8)) + Math.floor(ordinary / 16);
    assert.ok(ordinary - sends.held - preparations.held - building >= Math.floor(ordinary / 4), `${ordinary}`);
  }
});
