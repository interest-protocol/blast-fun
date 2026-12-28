import assert from "node:assert/strict";
import test from "node:test";

import { followedAsks, followedTrader } from "./followed-traders.ts";
import { barPeople, bubbleProfile, type PersonTrade, type SeenProfile } from "./people-bubbles.ts";
import type { Bar } from "./kline-model.ts";

const wallet = (digit: string) => `0x${digit.repeat(64)}`;
const [FRIEND, STRANGER] = [wallet("a"), wallet("b")];
const maya = { callsign: "maya", avatarUrl: null };
const followed = new Set([FRIEND, "maya"]);
const seenFrom = (sinceMs: number): ReadonlyMap<string, SeenProfile> => new Map([[FRIEND, { profile: maya, sinceMs }], [STRANGER, { profile: { callsign: "rho", avatarUrl: null }, sinceMs: 0 }]]);
const trade = (address: string, timestampMs: number, extra: Partial<Pick<PersonTrade, "labels" | "anonymous">> = {}): PersonTrade =>
  ({ id: `${address}:${timestampMs}`, address, timestampMs, side: "buy", usd: 20, labels: [], ...extra });

test("a followed trader is named only for trades the naming rule covers", () => {
  assert.deepEqual(followedTrader(trade(FRIEND, 100), followed, seenFrom(100)), maya);
  assert.equal(followedTrader(trade(FRIEND, 99), followed, seenFrom(100)), null, "made before the wallet was theirs");
  assert.equal(followedTrader(trade(FRIEND, 100), followed, new Map()), null, "nobody has answered yet");
  assert.equal(followedTrader(trade(FRIEND, 100, { anonymous: true }), followed, seenFrom(0)), null, "a withheld name stays withheld");
  assert.equal(followedTrader(trade(STRANGER, 100), followed, seenFrom(0)), null);
  const named: PersonTrade = { id: "n", address: null, profile: maya, timestampMs: 1, side: "buy", usd: 1, labels: [] };
  assert.deepEqual(followedTrader(named, followed, new Map()), maya, "a row that names its trader needs no other answer");
});

test("each followed wallet is asked about at its oldest and newest trade, and not again once named", () => {
  const trades = [trade(FRIEND, 300), trade(STRANGER, 250), trade(FRIEND, 200), trade(FRIEND, 100)];
  assert.deepEqual(followedAsks(trades, followed, new Map()), [{ address: FRIEND, timestampMs: 100 }, { address: FRIEND, timestampMs: 300 }]);
  assert.deepEqual(followedAsks(trades, followed, seenFrom(100)), []);
  assert.deepEqual(followedAsks([trade(FRIEND, 100)], followed, new Map()).length, 1);
  const many = Array.from({ length: 16 }, (_, i) => `0x${i.toString(16).padStart(64, "0")}`);
  const asks = followedAsks(many.map((address, i) => trade(address, i)), new Set(many), new Map());
  assert.deepEqual(asks.map(ask => ask.timestampMs), [15, 14, 13, 12, 11, 10, 9, 8, 7, 6], "the latest to trade, ten at most: two trades each fill one read");
  const named = new Map(many.slice(8).map(address => [address, { profile: maya, sinceMs: 0 }]));
  assert.deepEqual(followedAsks(many.map((address, i) => trade(address, i)), new Set(many), named).map(ask => ask.timestampMs), [7, 6], "answers start no further reads");
});

test("a mark is a followed trader's only by a trade the naming rule covers, and its face is still the biggest trader's", () => {
  const bar = { timestamp: 0, open: 1, high: 2, low: 1, close: 2, volume: 1 } as Bar;
  const people = (sinceMs: number) => barPeople([trade(STRANGER, 50), trade(FRIEND, 10)], [bar], new Set(), undefined, undefined, row => followedTrader(row, followed, seenFrom(sinceMs)) !== null);
  assert.deepEqual(people(0).map(({ address, followed: one }) => [address, one]), [[STRANGER, false], [FRIEND, true]]);
  assert.deepEqual(people(11).map(({ followed: one }) => one), [false, false], "traded before the wallet was linked");
  assert.deepEqual(bubbleProfile(people(0)[1]!, seenFrom(0), null), maya);
});
