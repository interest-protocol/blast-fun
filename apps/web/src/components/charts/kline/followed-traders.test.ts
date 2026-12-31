import assert from "node:assert/strict";
import test from "node:test";

import { followedAsks, followedNamed, followedTrader } from "./followed-traders.ts";
import { barPeople, bubbleProfile, rememberNames, rememberProfiles, type PersonTrade } from "./people-bubbles.ts";
import type { Bar } from "./kline-model.ts";

const wallet = (digit: string) => `0x${digit.repeat(64)}`;
const [FRIEND, STRANGER] = [wallet("a"), wallet("b")];
const maya = { callsign: "maya", avatarUrl: null };
const followed = new Set([FRIEND, "maya"]);
const READ = 1_000_000;
/** The server's answers for these trades: the friend's by name, or nobody's. */
const answered = (...asked: (readonly [timestampMs: number, profile: typeof maya | null])[]) =>
  asked.map(([timestampMs, profile]) => ({ data: { [`${FRIEND}:${timestampMs}`]: profile }, dataUpdatedAt: READ }));
const names = (...asked: Parameters<typeof answered>) => rememberNames(new Map(), answered(...asked));
const trade = (address: string, timestampMs: number, extra: Partial<Pick<PersonTrade, "labels" | "anonymous">> = {}): PersonTrade =>
  ({ id: `${address}:${timestampMs}`, address, timestampMs, side: "buy", usd: 20, labels: [], ...extra });

// Fails if a name known at one trade is put on another: the wallet may have been unlinked, and linked again, in between.
test("a trade is a followed trader's only when the server says so of that trade", () => {
  const known = names([100, maya], [300, maya]);
  assert.deepEqual([99, 100, 200, 300, 400].map(at => followedTrader(trade(FRIEND, at), followed, known)), [null, maya, null, maya, null]);
  assert.equal(followedTrader(trade(FRIEND, 100), followed, new Map()), null, "nobody has answered yet");
  assert.equal(followedTrader(trade(FRIEND, 100, { anonymous: true }), followed, known), null, "a withheld name stays withheld");
  assert.equal(followedTrader(trade(FRIEND, 100), new Set([STRANGER]), known), null, "nobody the viewer follows");
  const named: PersonTrade = { id: "n", address: null, profile: maya, timestampMs: 1, side: "buy", usd: 1, labels: [] };
  assert.deepEqual(followedTrader(named, followed, new Map()), maya, "a row that names its trader needs no other answer");
});

test("an answer of nobody takes the name off the wallet's earlier trades, and no later one", () => {
  const known = names([100, maya], [300, maya], [200, null]);
  assert.deepEqual([100, 200, 300].map(at => followedTrader(trade(FRIEND, at), followed, known)), [null, null, maya]);
  assert.equal(rememberNames(known, answered([300, { ...maya }], [200, null])), known, "nothing new keeps what is held");
});

test("the newest trades by followed wallets are asked about, one read's worth, and each once", () => {
  const trades = [trade(FRIEND, 300), trade(STRANGER, 250), trade(FRIEND, 200), trade(FRIEND, 200), trade(FRIEND, 100)];
  assert.deepEqual(followedAsks(trades, followed, new Map()).map(ask => ask.timestampMs), [300, 200, 100]);
  assert.deepEqual(followedAsks(trades, followed, names([300, maya], [200, null])).map(ask => ask.timestampMs), [100], "an answer of nobody is an answer too");
  const many = Array.from({ length: 30 }, (_, at) => trade(FRIEND, at));
  assert.deepEqual(followedAsks(many, followed, new Map()).map(ask => ask.timestampMs), Array.from({ length: 20 }, (_, i) => 29 - i));
  assert.deepEqual(followedAsks(many, followed, names([29, maya], [28, maya])).length, 18, "answers start no further reads");
});

test("one question keeps the names on all of a followed wallet's trades, and nobody's are not asked about", () => {
  const trades = [trade(FRIEND, 300), trade(STRANGER, 250), trade(FRIEND, 200), trade(FRIEND, 100)];
  assert.deepEqual(followedNamed(trades, followed, names([300, maya], [200, maya], [100, null])), [{ ask: { address: FRIEND, timestampMs: 200 }, readMs: READ }]);
  const many = Array.from({ length: 60 }, (_, at) => trade(FRIEND, at + 1)), held = names(...many.map(({ timestampMs }) => [timestampMs, maya] as const));
  const again = rememberNames(held, [{ data: { [`${FRIEND}:1`]: { ...maya } }, dataUpdatedAt: READ + 9 }]);
  assert.deepEqual([...new Set([...again.values()].map(({ readMs }) => readMs))], [READ + 9], "also on the trades past one read's worth");
});

// Fails if a name confirmed at one trade renews an earlier one, or another person's, or puts one on a trade that had none.
test("an answer confirms a name at later trades only, and only the same one", () => {
  const other = { callsign: "nova", avatarUrl: null };
  const known = rememberNames(names([100, maya], [200, maya], [300, null], [400, other], [500, maya]), [{ data: { [`${FRIEND}:200`]: maya }, dataUpdatedAt: READ + 9 }]);
  assert.deepEqual([...known.values()].map(({ profile, readMs }) => [profile?.callsign, readMs - READ]), [[undefined, 0], [undefined, 0], [undefined, 0], ["nova", 0], ["maya", 9]].map((row, at) => at === 1 ? ["maya", 9] : row));
});

test("a mark is a followed trader's only by a trade that is theirs, and its face is still the biggest trader's", () => {
  const bar = { timestamp: 0, open: 1, high: 2, low: 1, close: 2, volume: 1 } as Bar;
  const people = (at: number) => barPeople([trade(STRANGER, 50), trade(FRIEND, 10)], [bar], new Set(), undefined, undefined, row => followedTrader(row, followed, names([at, maya])) !== null);
  assert.deepEqual(people(10).map(({ address, followed: one }) => [address, one]), [[STRANGER, false], [FRIEND, true]]);
  assert.deepEqual(people(11).map(({ followed: one }) => one), [false, false], "another trade is theirs, not this one");
  assert.deepEqual(bubbleProfile(people(10)[1]!, rememberProfiles(new Map(), answered([10, maya])), null), maya);
});
