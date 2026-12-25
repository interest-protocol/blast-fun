import assert from "node:assert/strict";
import test from "node:test";

import { roundFace, roundsLine, type Round, type RoundCoin, type Rounds } from "./blast-mode-rounds.ts";
import { EXAMPLE_ROUNDS } from "./example-rounds.ts";

const ALL = "JOEY, MANIFEST, NOGAS";

test("several quick trades say in two or three words what they are doing, and how they ended", () => {
  const said = Object.fromEntries(Object.entries(EXAMPLE_ROUNDS).map(([state, { out, next }]) => {
    const { end, side, words } = roundFace((out ?? next)!);
    return [state, [end, side, words].join(" | ")];
  }));
  assert.deepEqual(said, {
    gathering: "gather | buy | 3 buys",
    buying: "wait | buy | Buying 3",
    asking: "wait | buy | Approve in Slush",
    more: "wait | buy | Buying 3",
    bought: "confirmed | buy | Bought 3",
    partly: "confirmed | buy | Bought 2 of 3",
    failed: "failed | buy | Not bought",
    unknown: "unknown | buy | Not finished yet",
    eight: "wait | buy | Buying 8",
    sells: "wait | sell | Selling 3",
  });
});

test("buys and sells in one round are trades, in the colour of a buy, and a wallet nobody can name is yours", () => {
  const { out } = EXAMPLE_ROUNDS.buying;
  const of = (state: RoundCoin["state"]) => out.coins.map((coin, at): RoundCoin => ({ ...coin, state, side: at === 0 ? "sell" : "buy" }));
  const words = [
    roundFace({ ...out, phase: "gathering", coins: of("waiting") }), roundFace({ ...out, coins: of("buying") }),
    roundFace({ ...out, phase: "done", coins: of("bought") }), roundFace({ ...out, phase: "done", coins: of("not_bought") }),
    roundFace({ ...out, phase: "signing", asks: true }),
  ];
  assert.deepEqual(words.map((face) => `${face.side} ${face.words}`), ["buy 3 trades", "buy Trading 3", "buy Traded 3", "buy Not traded", "buy Approve in your wallet"]);
});

test("a coin that was not bought stands among the last three where the first ones are only counted, and else keeps its place", () => {
  const stand = (out: Round) => {
    const coins = out.coins.map((coin, at): RoundCoin => at === 0 ? { ...coin, state: "not_bought" } : coin);
    return roundFace({ ...out, coins }).coins.map(({ symbol }) => symbol).join(" ");
  };
  assert.equal(stand(EXAMPLE_ROUNDS.eight.out), "KOALA TURBO PEPE BONK JOEY MANIFEST NOGAS WHEELS");
  assert.equal(stand(EXAMPLE_ROUNDS.buying.out), "JOEY MANIFEST NOGAS");
});

test("who hears the bar hears each coin by name, those left out apart, and what comes next", () => {
  const { buying, failed, gathering, more, partly, unknown } = EXAMPLE_ROUNDS;
  const without = ({ out }: Readonly<{ out: Round }>): Rounds => ({ out: { ...out, coins: out.coins.map((coin, at) => at === 0 ? { ...coin, state: "not_bought" } : coin) }, next: null });
  assert.deepEqual([gathering, more, partly, without(buying), without(unknown), failed].map(roundsLine), [
    `3 buys · ${ALL}`,
    `Buying 3 · ${ALL}. Next: WHEELS, KOALA`,
    "Bought 2 of 3 · JOEY, NOGAS. Not bought: MANIFEST",
    "Buying 2 · MANIFEST, NOGAS. Not bought: JOEY",
    "Not finished yet · MANIFEST, NOGAS. Not bought: JOEY",
    `Not bought · ${ALL}`,
  ]);
});
