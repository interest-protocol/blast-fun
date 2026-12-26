import assert from "node:assert/strict";
import test from "node:test";

import { followedAsks, followedFrom, followedTrader } from "./followed-traders.ts";
import { barPeople, bubbleProfile, type PersonTrade, type SeenProfile } from "./people-bubbles.ts";
import type { Bar } from "./kline-model.ts";

const wallet = (digit: string) => `0x${digit.repeat(64)}`;
const [FRIEND, STRANGER, DEV] = [wallet("a"), wallet("b"), wallet("d")];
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
  const many = Array.from({ length: 12 }, (_, i) => `0x${i.toString(16).padStart(64, "0")}`);
  const asks = followedAsks(many.map((address, i) => trade(address, i)), new Set(many), new Map());
  assert.deepEqual(asks.map(ask => ask.timestampMs), [11, 10, 9, 8, 7, 6, 5, 4], "the latest to trade, eight at most");
});

test("a followed trader's face comes after the viewer's and the dev's, and before everyone else's", () => {
  const bar = { timestamp: 0, open: 1, high: 2, low: 1, close: 2, volume: 1 } as Bar;
  const trades = [trade(STRANGER, 50), trade(FRIEND, 10), trade(DEV, 5, { labels: ["deployer"] }), trade(wallet("e"), 1)];
  const people = barPeople(trades, [bar], new Set([wallet("e")]), undefined, undefined, row => followedTrader(row, followed, seenFrom(0)));
  assert.deepEqual(people.map(person => person.address), [wallet("e"), DEV, FRIEND, STRANGER]);
  assert.deepEqual(bubbleProfile(people[2]!, seenFrom(0), null), maya);
});

test("the followed wallets alone, with nobody named behind them, are enough to mark a followed trade", () => {
  const read = followedFrom({ wallets: [FRIEND.toUpperCase().replace("0X", "0x")] });
  assert.deepEqual(followedTrader(trade(FRIEND, 100), read, seenFrom(100)), maya);
  assert.equal(followedAsks([trade(FRIEND, 100), trade(STRANGER, 100)], read, new Map()).length, 1);
  assert.equal(followedFrom({}).size, 0, "the switch is off, or the read gave up");
});

test("wallets already named take none of the places", () => {
  const many = Array.from({ length: 12 }, (_, i) => `0x${i.toString(16).padStart(64, "0")}`);
  const seen = new Map(many.slice(4).map(address => [address, { profile: maya, sinceMs: 0 }]));
  assert.deepEqual(followedAsks(many.map((address, i) => trade(address, i)), new Set(many), seen).map(ask => ask.timestampMs), [3, 2, 1, 0]);
});
