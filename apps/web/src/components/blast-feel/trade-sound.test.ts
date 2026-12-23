import assert from "node:assert/strict";
import test from "node:test";

import { coinCall, onBeat, priceNote, TradeSounds, type HeardTrade } from "./trade-sound.ts";

type Hit = { clip: string; at: number; cutAt: number | null };

function rig(music: number | null = null) {
  const hits: Hit[] = [];
  const clock = { now: 100 };
  const sounds = new TradeSounds({
    get now() { return clock.now; },
    play(clip, options) {
      const hit: Hit = { clip, at: options?.at ?? clock.now, cutAt: null };
      hits.push(hit);
      return { stop: () => { hit.cutAt ??= clock.now; } };
    },
  }, () => music);
  const hear = (usd: number | null, change: Partial<HeardTrade> = {}, away = false) =>
    sounds.hear({ coin: "0x1::fluff::FLUFF", digest: "d", event: "1:1:1", pool: "curve", side: "buy", usd, price: 1, ...change }, away);
  /** What came out of the speaker: everything not dropped before it started. */
  const heard = () => hits.filter(({ at, cutAt }) => cutAt === null || cutAt > at).map(({ clip }) => clip);
  return { clock, hits, hear, heard, silence: () => sounds.silence(), moved: () => sounds.moved(), played: (digest: string) => sounds.played(digest), giveWay: (digest: string) => sounds.giveWay(digest) };
}

test("ten trades that arrive together make one sound: the biggest one's", () => {
  const { clock, hear, heard } = rig();
  for (const usd of [5, 12, 40, 3, 9, 250, 8, 20, 60, 7]) {
    hear(usd, { side: usd === 250 ? "sell" : "buy" });
    clock.now += 0.005;
  }
  assert.deepEqual(heard(), ["bigsell"]);
  clock.now += 1.1;
  hear(5);
  assert.deepEqual(heard(), ["bigsell", "buy3"], "a second later the next one sounds");
});

test("only a transaction that was really heard counts as heard", () => {
  const { clock, hear, heard, silence, played, giveWay } = rig();
  hear(20, { digest: "small" });
  hear(300, { digest: "big" });
  hear(5, { digest: "late" });
  assert.deepEqual(["small", "big", "late"].map(played), [false, true, false]);
  clock.now += 2;
  silence();
  assert.equal(played("big"), true);
  hear(20, { digest: "dropped" });
  silence();
  assert.equal(played("dropped"), false, "it never came out of the speaker");
  const before = heard().length;
  hear(20, { digest: "mine" });
  giveWay("other");
  assert.equal(played("mine"), true);
  giveWay("mine");
  assert.deepEqual([played("mine"), heard().length], [false, before], "the toast sounds in its place");
  hear(20, { digest: "mine" });
  clock.now += 0.2;
  giveWay("mine");
  assert.equal(played("mine"), true, "it sounded already, so the toast is silent");
});

test("for a second after a hit only a bigger size cuts in, and it cuts the hit short", () => {
  const { clock, hits, hear, heard } = rig();
  hear(5);
  clock.now += 0.1;
  for (const usd of [90, 250, 300]) {
    hear(usd);
    clock.now += 0.1;
  }
  assert.deepEqual(heard(), ["buy3", "big1"]);
  assert.notEqual(hits[0]!.cutAt, null);
});

test("another coin, another tab or losing the turn drops a sound that is still to come", () => {
  const coin = rig();
  coin.hear(5_000);
  coin.hear(5, { coin: "0x2::koi::KOI" });
  assert.deepEqual(coin.heard(), ["buy3"]);
  const left = rig();
  left.hear(9);
  left.clock.now += 0.04;
  left.moved();
  assert.deepEqual(left.heard(), []);
  left.hear(9);
  left.clock.now += 0.5;
  left.moved();
  left.hear(110, {}, true);
  assert.deepEqual([left.heard()[0], left.heard().length], ["buy3", 5], "the coin's three notes come first there");
  const lost = rig();
  lost.hear(400, {}, true);
  lost.silence();
  assert.deepEqual(lost.heard(), []);
  const burst = rig();
  for (let usd = 200; usd < 240; usd += 1) burst.hear(usd, {}, true);
  burst.moved();
  assert.deepEqual(burst.heard(), []);
  const tail = rig();
  tail.hear(5_000);
  tail.clock.now += 1.2;
  tail.hear(5);
  tail.silence();
  assert.ok(tail.hits.every(({ cutAt }) => cutAt !== null), "the huge one still ringing stops too");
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
  const { clock, hits, hear, heard } = rig();
  hear(99, {}, true);
  assert.deepEqual(heard(), []);
  hear(400, { side: "sell" }, true);
  const { notes } = coinCall("0x1::fluff::FLUFF");
  assert.deepEqual(heard(), [...notes.map((note) => `buy${note}`), "bigsell"]);
  assert.ok(hits.every(({ at }, index) => index === 0 || at > hits[index - 1]!.at));
  assert.deepEqual(coinCall("0x1::fluff::FLUFF"), coinCall("0x1::fluff::FLUFF"));
  assert.notDeepEqual(coinCall("0x1::fluff::FLUFF"), coinCall("0x2::koi::KOI"));
  clock.now += 2;
  hear(200, {}, true);
  assert.equal(heard().length, 8, "two seconds later the next one gets its whole phrase");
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
