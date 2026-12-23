import assert from "node:assert/strict";
import test from "node:test";

import { coinCall, onBeat, priceNote, TradeSounds, type HeardTrade } from "./trade-sound.ts";

type Hit = { clip: string; at: number; cut: boolean };

function rig(music: number | null = null) {
  const hits: Hit[] = [];
  const clock = { now: 100 };
  const sounds = new TradeSounds({
    get now() { return clock.now; },
    play(clip, options) {
      const hit = { clip, at: options?.at ?? clock.now, cut: false };
      hits.push(hit);
      return { stop: () => { hit.cut = true; } };
    },
  }, () => music);
  const hear = (usd: number | null, change: Partial<HeardTrade> = {}, away = false) =>
    sounds.hear({ coin: "0x1::fluff::FLUFF", pool: "curve", side: "buy", usd, price: 1, ...change }, away);
  const heard = () => hits.filter(({ cut }) => !cut).map(({ clip }) => clip);
  return { clock, hits, hear, heard };
}

test("ten trades in one second make one sound: the biggest one's", () => {
  const { clock, hear, heard } = rig();
  for (const usd of [5, 12, 40, 3, 9, 250, 8, 20, 60, 7]) {
    hear(usd, { side: usd === 250 ? "sell" : "buy" });
    clock.now += 0.1;
  }
  assert.deepEqual(heard(), ["bigsell"]);
  clock.now += 1;
  hear(5);
  assert.deepEqual(heard(), ["bigsell", "buy3"], "a second later the next one sounds");
});

test("size: silent under $1, small, big from $100, huge from $1,000; an unknown size is small", () => {
  const clipOf = (usd: number | null, side: "buy" | "sell" = "buy") => {
    const { hear, heard } = rig();
    hear(usd, { side });
    return heard();
  };
  assert.deepEqual([clipOf(0.99), clipOf(1), clipOf(null, "sell"), clipOf(100), clipOf(999, "sell"), clipOf(1_000)], [[], ["buy3"], ["sell3"], ["big1"], ["bigsell"], ["whale"]]);
});

test("the note climbs with the price, and another pool's or coin's prices do not move it", () => {
  assert.deepEqual([priceNote([], 5), priceNote([1, 2], 3), priceNote([2, 3], 1), priceNote([0, 7], 4)], [3, 7, 0, 4]);
  const { clock, hear, heard } = rig();
  for (const [price, pool] of [[1, "a"], [2, "a"], [900, "b"], [1, "a"]] as const) {
    hear(5, { price, pool });
    clock.now += 1.1;
  }
  hear(5, { price: 50, coin: "0x2::koi::KOI", pool: "a" });
  assert.deepEqual(heard(), ["buy3", "buy7", "buy3", "buy0", "buy3"]);
});

test("in another tab a small trade is silent, and a big one comes after the coin's own three notes", () => {
  const { hits, hear, heard } = rig();
  hear(99, {}, true);
  assert.deepEqual(heard(), []);
  hear(400, { side: "sell" }, true);
  const { notes } = coinCall("0x1::fluff::FLUFF");
  assert.deepEqual(heard(), [...notes.map((note) => `buy${note}`), "bigsell"]);
  assert.ok(hits.every(({ at }, index) => index === 0 || at > hits[index - 1]!.at));
  assert.deepEqual(coinCall("0x1::fluff::FLUFF"), coinCall("0x1::fluff::FLUFF"));
  assert.notDeepEqual(coinCall("0x1::fluff::FLUFF"), coinCall("0x2::koi::KOI"));
});

test("with music on, a hit lands on the track's half beat and never early", () => {
  const half = 60 / 136.105 / 2;
  for (const music of [3, 40.3, 95.77, 171.2]) {
    const { hits, hear } = rig(music);
    hear(5);
    const wait = hits[0]!.at - 100;
    assert.ok(wait >= 0.07 && wait <= 0.08 + half, `${wait}`);
    assert.ok(Math.abs(onBeat(hits[0]!.at, 100, music) - hits[0]!.at) < 1e-6, "already on the grid");
  }
});
