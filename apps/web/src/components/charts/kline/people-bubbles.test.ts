import assert from "node:assert/strict";
import test from "node:test";
import type { Bar } from "./kline-model.ts";
import { DEV_PIN, GAP, MERGE_BARS, devPinTop, pinFloor, visibleTrades, retainCreatorTrades, includeCreatorTrades, barPeople, bubbleHeadroom, bubblePitch, layoutBubbles, tradeMarkerInset, MAX_PEOPLE, moreWidth, mousePress, personIdentity, personTrades, profileAt, bubbleProfile, currentRows, rememberProfiles, RING, STACK_LIMIT, tradeUsd, type Bubble, type Person, type PersonTrade } from "./people-bubbles.ts";

import { isActivityTrade, parseClassifiedActivityPage } from "@blast/core/modules/launchpad-contract/activity.ts";
import { classifiedActivityBody } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/activity-fixtures.ts";
import { COIN_FIXTURE } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";

const MINUTE = 60_000;
const T0 = 1_795_188_300_000;
const A = `0x${"a".repeat(64)}`, B = `0x${"b".repeat(64)}`, C = `0x${"c".repeat(64)}`, D = `0x${"d".repeat(64)}`, E = `0x${"e".repeat(64)}`, ME = `0x${"f".repeat(64)}`;
const bar = (minute: number, low = 1, high = 2): Bar => ({ timestamp: T0 + minute * MINUTE, open: low, high, low, close: high, volume: 1 });
let nextTradeId = 0;
const trade = (address: string, minute: number, side: "buy" | "sell", usd: number | null = 10, labels: PersonTrade["labels"] = []): PersonTrade =>
  ({ id: String(nextTradeId++), address, timestampMs: T0 + minute * MINUTE + 1_000, side, usd, labels });
const bars = [bar(0), bar(1, 3, 5), bar(2)];

test("one marker per wallet and direction, merging its trades within a few bars", () => {
  const people = barPeople([trade(A, 1, "buy", 30), trade(A, 1, "sell", 10, ["whale"]), trade(A, 2, "sell", 5), trade(B, 1, "sell", 7)], bars, new Set());
  const find = (address: string, side: "buy" | "sell") => people.find((person) => person.address === address && person.side === side)!;
  assert.equal(people.length, 3);
  const bought = find(A, "buy"), sold = find(A, "sell");
  assert.deepEqual(
    { bar: bought.bar, high: bought.high, low: bought.low, bought: bought.bought, sold: bought.sold, buys: bought.buys, labels: bought.labels },
    { bar: T0 + MINUTE, high: 5, low: 3, bought: 30, sold: null, buys: 1, labels: [] },
  );
  // The sell on the next bar joins the run that started on bar 1, anchored there.
  assert.deepEqual(
    { bar: sold.bar, bought: sold.bought, sold: sold.sold, sells: sold.sells, labels: sold.labels },
    { bar: T0 + MINUTE, bought: null, sold: 15, sells: 2, labels: ["whale"] },
  );
  // Each trade in the run, newest first, for the card's list.
  assert.deepEqual(sold.trades.map(({ side, usd }) => [side, usd]), [["sell", 5], ["sell", 10]]);
  assert.deepEqual({ side: find(B, "sell").side, bought: find(B, "sell").bought }, { side: "sell", bought: null });
  // A trade MERGE_BARS bars after the run starts opens a new marker.
  const long = Array.from({ length: MERGE_BARS + 2 }, (_, minute) => bar(minute));
  assert.equal(barPeople([trade(A, 0, "buy"), trade(A, MERGE_BARS - 1, "buy")], long, new Set()).length, 1);
  assert.equal(barPeople([trade(A, 0, "buy"), trade(A, MERGE_BARS, "buy")], long, new Set()).length, 2);
  // Before the first bar there is nowhere to put a trade; an unknown size is unknown, not zero.
  assert.equal(barPeople([trade(A, -1, "buy")], bars, new Set()).length, 0);
  assert.equal(barPeople([trade(A, 0, "buy", 4), trade(A, 0, "buy", null)], bars, new Set())[0]!.bought, null);
});

// Fails if a trader's real dollars under a cent print as $0, or an unknown size prints as a figure.
test("a trader's dollars under a cent are never written as nothing", () => {
  const rows = parseClassifiedActivityPage(COIN_FIXTURE.launchId, classifiedActivityBody("live", { limit: 100 }, T0)).activity;
  const row = rows.find((item) => item.actor && isActivityTrade(item))!;
  const [tiny] = personTrades([{ ...row, volumeUsd: "0.00", amounts: { ...row.amounts, quote: 1n } }], null, 9, null);
  assert.equal(tradeUsd(tiny!.usd), "<$0.01");
  assert.deepEqual([tradeUsd(Number.MIN_VALUE), tradeUsd(0.004), tradeUsd(0.5), tradeUsd(0), tradeUsd(null)], ["<$0.01", "<$0.01", "$0.50", "$0", "—"]);
});

test("the viewer's own wallets are marked whatever the address case", () => {
  const [person] = barPeople([trade(ME, 0, "buy")], bars, new Set([ME.toLowerCase()]));
  assert.equal(person!.own, true);
  assert.equal(barPeople([trade(ME.toUpperCase().replace("0X", "0x"), 0, "buy")], bars, new Set([ME]))[0]!.own, true);
});

// Bars 10 px apart on a 1,000 px plot; y grows down, so a bar's pixel y is (40 - price) × 10.
const px = (price: number) => (40 - price) * 10;
const place = (person: Person) => ({ x: (person.bar - T0) / MINUTE * 10, top: px(person.high), bottom: px(person.low) });
const person = (address: string, minute: number, extra: Partial<Extract<Person, { address: string }>> = {}): Person =>
  ({ address, bar: T0 + minute * MINUTE, side: "buy", high: 20, low: 10, bought: 1, sold: null, buys: 1, sells: 0, labels: [], own: false, followed: null, firstMs: T0 + minute * MINUTE, lastMs: T0 + minute * MINUTE, trades: [], ...extra });
const SIZE = 24;
/** Empty px between a bubble (ring included) and the price at y `price` under it, or over it for `under`. */
const gapOver = (y: number, price: number) => price - (y + SIZE / 2 + RING);
const gapUnder = (y: number, price: number) => (y - SIZE / 2 - RING) - price;
const CLEAR = SIZE * GAP;
const sell = { side: "sell", buys: 0, sells: 1, bought: null, sold: 1 } as const;

test("zoomed in, a sell floats a quarter bubble over its bar's high and a buy the same gap under its low", () => {
  const bubbles = layoutBubbles([person(A, 0), person(B, 30), person(C, 60, sell)], place, 1_000, 400, SIZE);
  assert.equal(bubbles.length, 3);
  assert.ok(bubbles.every((bubble) => bubble.kind === "person"));
  const y = (address: string) => bubbles.find((bubble) => bubble.kind === "person" && bubble.person.address === address)!.y;
  // The high is at y 200 and the low at y 300: the gap, and no more than a pixel past it.
  for (const address of [A, B]) assert.ok(gapUnder(y(address), px(10)) >= CLEAR && gapUnder(y(address), px(10)) < CLEAR + 1, String(y(address)));
  assert.ok(gapOver(y(C), px(20)) >= CLEAR && gapOver(y(C), px(20)) < CLEAR + 1, String(y(C)));
});

test("a bubble keeps its gap over a taller neighbouring bar under it, so the price stays readable", () => {
  // The next bar, 10 px to the right, reaches price 30 (y 100): the bubble rises over it too.
  const [bubble] = layoutBubbles([person(A, 0, sell)], place, 1_000, 400, SIZE, { spans: [{ x: 10, top: px(30), bottom: px(25) }, { x: 200, top: 0, bottom: 10 }] });
  assert.ok(gapOver(bubble!.y, px(30)) >= CLEAR, String(bubble!.y));
  // A buy sinks under a lower neighbour the same way.
  const [buy] = layoutBubbles([person(A, 0)], place, 1_000, 400, SIZE, { spans: [{ x: 10, top: px(15), bottom: px(5) }] });
  assert.ok(gapUnder(buy!.y, px(5)) >= CLEAR, String(buy!.y));
  // A bar far away changes nothing.
  assert.equal(layoutBubbles([person(A, 0)], place, 1_000, 400, SIZE, { spans: [{ x: 200, top: 0, bottom: 10 }] })[0]!.y, layoutBubbles([person(A, 0)], place, 1_000, 400, SIZE)[0]!.y);
});

test("a bar at the top of the plot puts its stack the same gap under the low instead", () => {
  const top = [person(A, 0, { ...sell, high: 39.5, low: 30 }), person(B, 0, { ...sell, high: 39.5, low: 30 })];
  const ys = layoutBubbles(top, place, 1_000, 400, SIZE).map((bubble) => bubble.y);
  assert.ok(ys.every((y) => gapUnder(y, px(30)) >= CLEAR), ys.join());
  assert.equal(new Set(ys).size, 2);
});

test("the chart keeps room for one bubble and its gap over the highest price, under the legends", () => {
  // A bar whose high sits the headroom below the legends' inset gets its bubble above it, not under.
  const inset = 20, high = 40 - (inset + bubbleHeadroom(SIZE)) / 10;
  const [bubble] = layoutBubbles([person(A, 0, { ...sell, high, low: high - 1 })], place, 1_000, 400, SIZE, { topInset: inset });
  assert.ok(bubble!.y - SIZE / 2 >= inset && gapOver(bubble!.y, px(high)) >= CLEAR, String(bubble!.y));
});

test("a stack with room for only one bubble over the price folds into +N instead of covering it", () => {
  // Three traders on a bar whose high leaves one slot under the legends and none under its low.
  const inset = 20, high = 40 - (inset + bubbleHeadroom(SIZE)) / 10;
  const crowd = [person(A, 0, { ...sell, high, low: 0.5 }), person(B, 0, { ...sell, high, low: 0.5 }), person(C, 0, { ...sell, high, low: 0.5 })];
  const bubbles = layoutBubbles(crowd, place, 1_000, 400, SIZE, { topInset: inset });
  assert.deepEqual(bubbles.map((bubble) => bubble.kind === "more" && bubble.people.length), [3]);
  assert.ok(gapOver(bubbles[0]!.y, px(high)) >= CLEAR, String(bubbles[0]!.y));
  // Two slots: one person and a +2. The viewer's own bubble still shows.
  const two = layoutBubbles(crowd, place, 1_000, 400, SIZE, { topInset: inset - bubblePitch(SIZE) });
  assert.deepEqual(two.map((bubble) => bubble.kind), ["person", "more"]);
  assert.ok(two.every((bubble) => gapOver(bubble.y, px(high)) >= CLEAR), two.map((bubble) => bubble.y).join());
  const mine = layoutBubbles([...crowd.slice(1), person(ME, 0, { ...sell, high, low: 0.5, own: true })], place, 1_000, 400, SIZE, { topInset: inset });
  assert.ok(mine.some((bubble) => bubble.kind === "person" && bubble.person.own));
});

test("zoomed out, a crowded column shows its first people and folds the rest into +N", () => {
  // Bars 10 px apart, 24 px bubbles: minutes 0–2 share the first column.
  const crowd = [person(A, 0), person(B, 1), person(C, 1, { lastMs: T0 + 1.5 * MINUTE }), person(D, 2), person(E, 2, { labels: ["sniper"] })];
  const bubbles = layoutBubbles(crowd, place, 1_000, 400, SIZE);
  const shown = bubbles.filter((bubble) => bubble.kind === "person");
  const more = bubbles.find((bubble) => bubble.kind === "more");
  assert.equal(shown.length, STACK_LIMIT - 1);
  assert.equal(more?.kind === "more" && more.people.length, crowd.length - (STACK_LIMIT - 1));
  // Tagged wallets rank first, then the newest.
  assert.deepEqual(shown.map((bubble) => bubble.kind === "person" && bubble.person.address), [E, D]);
  // A column that fits shows everyone and no +N.
  assert.equal(layoutBubbles(crowd.slice(0, STACK_LIMIT), place, 1_000, 400, SIZE).filter((bubble) => bubble.kind === "more").length, 0);
});

test("a buyer and a seller on one busy bar split: the buy under the low, the sell over the high", () => {
  const [buy, sold] = ["buy", "sell"].map((side) => layoutBubbles([person(A, 0), person(B, 0, { ...sell, sells: 2, sold: 5 })], place, 1_000, 400, SIZE)
    .find((bubble) => bubble.kind === "person" && bubble.person.side === side)!.y);
  assert.ok(gapUnder(buy!, px(10)) >= CLEAR, String(buy));
  assert.ok(gapOver(sold!, px(20)) >= CLEAR, String(sold));
});

test("a +N keeps its identity while the chart scrolls, so its open card stays open", () => {
  const crowd = [person(A, 0), person(B, 0), person(C, 0), person(D, 0)];
  const key = (shift: number) => layoutBubbles(crowd, (one) => ({ ...place(one), x: place(one).x + shift }), 1_000, 400, SIZE).find((bubble) => bubble.kind === "more")?.key;
  assert.ok(key(100));
  assert.equal(key(100), key(137.4));
});

test("a wide candle next to a column counts as under it when the chart is zoomed in", () => {
  // The neighbour sits 30 px away: out of reach of a 24 px bubble on thin candles, under it once candles are 40 px wide.
  const tall = [{ x: 130, top: px(30), bottom: px(25) }];
  const thin = layoutBubbles([person(A, 10, sell)], place, 1_000, 400, SIZE, { spans: tall, halfBar: 2 })[0]!;
  const wide = layoutBubbles([person(A, 10, sell)], place, 1_000, 400, SIZE, { spans: tall, halfBar: 20 })[0]!;
  assert.ok(thin.y > px(30), String(thin.y));
  assert.ok(gapOver(wide.y, px(30)) >= CLEAR, String(wide.y));
});

test("the viewer's own trades always show, even in a full column", () => {
  const crowd = [person(A, 0), person(B, 0), person(C, 1), person(D, 1), person(ME, 2, { own: true }), person(E, 2, { own: true, address: `${E}0` })];
  const bubbles = layoutBubbles(crowd, place, 1_000, 400, SIZE);
  const own = bubbles.filter((bubble) => bubble.kind === "person" && bubble.person.own);
  assert.equal(own.length, 2);
  const more = bubbles.find((bubble) => bubble.kind === "more");
  assert.ok(more?.kind === "more" && more.people.every((folded) => !folded.own));
  // Off-plot people are skipped; own trades are kept in the people list past the cap.
  assert.equal(layoutBubbles([person(A, 200)], place, 1_000, 400, SIZE).length, 0);
  const many = Array.from({ length: 300 }, (_, index) => trade(`0x${index.toString(16).padStart(64, "0")}`, 0, "buy"));
  assert.ok(barPeople([...many, trade(ME, 0, "buy")], bars, new Set([ME])).some((kept) => kept.own));
});

test("the bubble cap counts only people on screen, so scrolling back still shows the older ones", () => {
  // Newest first, as barPeople returns them: 300 off-screen newer people, then 5 visible older ones.
  const offscreen = Array.from({ length: 300 }, (_, index) => person(`0x${index.toString(16).padStart(64, "0")}`, 500, { lastMs: T0 + 900 * MINUTE }));
  const visible = [person(A, 0), person(B, 10), person(C, 20), person(D, 30), person(E, 40)];
  assert.equal(layoutBubbles([...offscreen, ...visible], place, 1_000, 400, SIZE).length, 5);
  const crowd = Array.from({ length: MAX_PEOPLE + 50 }, (_, index) => person(`0x${index.toString(16).padStart(64, "0")}`, index % 99));
  assert.ok(layoutBubbles(crowd, place, 1_000, 10_000, SIZE).length <= MAX_PEOPLE);
});

/** A bubble's box on the plot, its ring included: a "+N" grows to the right from where a face would start. */
const box = (bubble: Bubble, size: number) => {
  const width = bubble.kind === "more" ? moreWidth(bubble.people.length, size) : size;
  return { left: bubble.x - size / 2 - RING, right: bubble.x - size / 2 + width + RING, top: bubble.y - size / 2 - RING, bottom: bubble.y + size / 2 + RING };
};
const overlaps = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test("no two bubbles ever overlap, rings and +N included, however the trades fall", () => {
  // Closer than a pitch in one place, wider in another: fixed bins would put some of them 10 px apart.
  const few = layoutBubbles([person(A, 10), person(B, 13), person(C, 14), person(D, 16)], place, 1_000, 400, SIZE);
  assert.equal(few.length, 4);
  // Busy charts: up to 40 wallets per bar on bars 1–12 px apart, prices anywhere on the plot, both bubble sizes.
  let seed = 7;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  for (let round = 0; round < 200; round++) {
    const size = round % 2 ? 18 : 20;
    const spacing = 1 + Math.floor(random() * 12);
    const crowd = Array.from({ length: 20 + Math.floor(random() * 180) }, (_, index) => {
      const at = Math.floor(random() * 60), high = 2 + random() * 36, low = high - random() * Math.min(high - 1, 10);
      return { ...person(`0x${index.toString(16).padStart(64, "0")}`, at, { ...random() < .5 ? sell : {}, high, low, own: random() < .03, labels: random() < .1 ? ["whale"] : [] }), bar: T0 + at * MINUTE };
    });
    const placeAt = (one: Person) => ({ x: (one.bar - T0) / MINUTE * spacing, top: px(one.high), bottom: px(one.low) });
    // Every third plot is also named at mid-height, where the crowd stands: keeping off the name breaks none of this.
    const names = round % 3 ? [] : [{ left: spacing * 20, right: spacing * 20 + 64, top: 180, bottom: 196 }];
    const bubbles = layoutBubbles(crowd, placeAt, 1_000, 400, size, { topInset: 20, names });
    const boxes = bubbles.map((bubble) => box(bubble, size));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      assert.ok(!overlaps(boxes[i]!, boxes[j]!), `round ${round}: ${bubbles[i]!.key} and ${bubbles[j]!.key} overlap`);
    }
    assert.equal(bubbles.flatMap((bubble) => bubble.kind === "more" ? bubble.people : [bubble.person]).length, crowd.length, `round ${round}: every trader is drawn or in a +N`);
    // Each column sits over its own traders: never pushed past them, however many "+NN" columns come before.
    const columns = Map.groupBy(bubbles, (bubble) => `${bubble.x}:${(bubble.kind === "more" ? bubble.people[0]! : bubble.person).side}`);
    for (const column of columns.values()) {
      const x = column[0]!.x;
      const xs = column.flatMap((bubble) => bubble.kind === "more" ? bubble.people : [bubble.person]).map((one) => placeAt(one).x);
      assert.ok(x >= Math.max(size / 2 + 4, Math.min(...xs)) && x <= Math.max(size / 2 + 4, Math.max(...xs)), `round ${round}: column at ${x} is off its traders (${Math.min(...xs)}–${Math.max(...xs)})`);
    }
  }
});

test("six own-wallet trades on a short touch plot share a reachable overflow button", () => {
  const people = Array.from({ length: 6 }, (_, index) => person(ME, index, { own: true }));
  const shown = layoutBubbles(people, p => ({ ...place(p), x: 90 }), 320, 245, 44, { topInset: 32, stackLimit: 1 });
  const centers = shown.map(b => b.y).sort((a, b) => a - b);
  assert.equal(centers.length, 4);
  assert.ok(centers.every((y, i) => y >= 54 && y <= 223 && (!i || y - centers[i - 1] >= 50)));
  assert.equal(shown.flatMap(b => b.kind === "more" ? b.people : [b.person]).length, 6);
});

test("the viewer's sells never hide under their buys where the plot has no room over the candle", () => {
  // Two neighbouring bars near the top of a phone's plot, each with own buys and sells: one slot fits over them.
  const mine = [0, 1].flatMap((minute) => [person(ME, minute, { own: true, high: 31, low: 30.5 }), person(ME, minute, { ...sell, own: true, high: 31, low: 30.5 })]);
  for (const height of [310, 200, 150]) {
    const shown = layoutBubbles(mine, place, 320, height, 44, { topInset: 32, stackLimit: 1, faceSize: 24 });
    const ys = shown.map((bubble) => bubble.y).sort((a, b) => a - b);
    assert.ok(ys.every((y, i) => y >= 54 && y <= height - 22 && (!i || y - ys[i - 1]! >= bubblePitch(44))), `${height}: ${ys.join()}`);
    assert.equal(shown.flatMap((bubble) => bubble.kind === "more" ? bubble.people : [bubble.person]).length, 4, `${height}: every trade is drawn or in a +N`);
  }
});

/** People at given px, for layouts read off a real screen: x, top, bottom. */
function placedAt(spots: readonly (readonly [Person, number, number, number])[]) {
  const at = new Map(spots.map(([one, x, top, bottom]) => [one, { x, top, bottom }]));
  return [spots.map(([one]) => one), (one: Person) => at.get(one)!] as const;
}
const shownIn = (bubbles: readonly Bubble[]) => bubbles.flatMap((bubble) => bubble.kind === "more" ? bubble.people : [bubble.person]).length;
const PHONE = { topInset: 28, faceSize: 18, stackLimit: 1 }, NARROW = { topInset: 28, stackLimit: 1, halfBar: 1 };

test("no bubble covers a key level's name: it slides past, on a wide plot and a phone's", () => {
  // Read off a real chart: "Your entry" sits just under the newest candle, on the trader's own buys.
  const entry = { left: 767, right: 831, top: 206, bottom: 222 };
  const mine = [person(ME, 0, { own: true }), person(ME, 0, { ...sell, own: true })];
  const [people, at] = placedAt(mine.map((one) => [one, 799, 194, 202] as const));
  for (const [size, options] of [[20, { topInset: 28 }], [44, PHONE]] as const) {
    const face = "faceSize" in options ? options.faceSize : size;
    const covered = (names: (typeof entry)[]) => layoutBubbles(people, at, 833, 286, size, { ...options, names })
      .filter((bubble) => names.some((name) => overlaps(box(bubble, face), name)));
    const free = layoutBubbles(people, at, 833, 286, size, options);
    assert.ok(free.some((bubble) => overlaps(box(bubble, face), entry)), "without the names, the buy lands on the name");
    assert.deepEqual(covered([entry]), []);
    assert.deepEqual(covered([{ ...entry, top: 174, bottom: 190 }]), [], "a name over the candle moves the sell");
    assert.deepEqual(covered([entry, { ...entry, top: 224, bottom: 240 }]), [], "past two stacked names");
    const shown = layoutBubbles(people, at, 833, 286, size, { ...options, names: [{ ...entry, left: 0, right: 64 }] });
    assert.deepEqual(shown, free, "a name in another column moves nothing");
    // No room under the name: the trade still shows.
    assert.equal(shownIn(layoutBubbles(people, at, 833, 232, size, { ...options, names: [entry] })), 2);
  }
});

test("keeping off a name folds a stack before it covers the name, and never costs a trade or an event pin its place", () => {
  const nobodyOn = (name: Parameters<typeof overlaps>[1], bubbles: readonly Bubble[], size: number) => !bubbles.some((bubble) => overlaps(box(bubble, size), name));
  // Three buys under a tall candle: past the name there is room for one face and a "+2".
  const [three, threeAt] = placedAt([A, B, C].map((address) => [person(address, 0), 799, 90, 195] as const));
  const entry = { left: 767, right: 831, top: 206, bottom: 222 };
  const folded = layoutBubbles(three, threeAt, 833, 286, 20, { topInset: 28, names: [entry] });
  assert.deepEqual([folded.length, shownIn(folded), nobodyOn(entry, folded, 20)], [2, 3, true]);
  // With less room, one "+3" stands clear of it; the viewer always keeps a face of their own.
  const [low, lowAt] = placedAt([A, B, C].map((address) => [person(address, 0), 799, 30, 174] as const));
  const lower = { ...entry, top: 230, bottom: 246 };
  const group = layoutBubbles(low, lowAt, 833, 286, 20, { topInset: 28, names: [lower] });
  assert.deepEqual([group.length, shownIn(group), nobodyOn(lower, group, 20)], [1, 3, true]);
  const mine = (name: typeof lower) => layoutBubbles(low.map((one) => ({ ...one, own: true })), () => lowAt(low[0]!), 833, 286, 20, { topInset: 28, names: [name] });
  const faces = (bubbles: readonly Bubble[]) => bubbles.filter((bubble) => bubble.kind === "person").length;
  const fits = { ...lower, top: 232, bottom: 248 };
  assert.deepEqual([mine(fits).length, shownIn(mine(fits)), faces(mine(fits)), nobodyOn(fits, mine(fits), 20)], [2, 3, 1, true], "one face and a +2, over the name");
  assert.deepEqual([mine(lower).length, shownIn(mine(lower)), faces(mine(lower))], [2, 3, 1], "a px less, and it still covers no more than those two");

  // Read off a real chart: three of the viewer's buys and sells and others' share the newest candles, under "Chart high".
  const busy = Array.from({ length: 13 }, (_, i) => person(i % 7 < 3 ? ME : `0x${i.toString(16).padStart(64, "0")}`, i, { ...(i > 6 && sell), own: i % 7 < 3 }));
  const [traders, tradersAt] = placedAt(busy.map((one, i) => [one, 820 + (i % 7) * 2, 233, 244] as const));
  const high = { left: 803, right: 866, top: 34, bottom: 50 };
  const entryName = { ...high, top: 208, bottom: 224 };
  const tower = layoutBubbles(traders, tradersAt, 869, 341, 20, { names: [high, entryName] });
  assert.deepEqual([shownIn(tower), nobodyOn(high, tower, 20), nobodyOn(entryName, tower, 20)], [13, true, true]);
  for (const side of ["buy", "sell"] as const) {
    const own = tower.filter((bubble) => bubble.kind === "person" && bubble.person.own && bubble.person.side === side);
    assert.ok(own.length > 0, `the viewer keeps a face among the ${side}s`);
    assert.ok(own.every((bubble) => side === "buy" ? bubble.y > 244 : bubble.y < 233), `the ${side}s stand on their own side of the candle`);
  }

  // Moving the buys off the name would leave the first sell no spot.
  const sellers = Array.from({ length: 10 }, (_, i) => [person(`0x${i.toString(16).padStart(64, "0")}`, i, sell), i ? 765 : 740, 100, 105] as const);
  const [crowd, crowdAt] = placedAt([[person(A, 10), 795, 108, 113], [person(B, 11), 825, 108, 113], ...sellers]);
  const crowded = layoutBubbles(crowd, crowdAt, 850, 200, 20, { ...NARROW, pins: [{ x: 745, y: 60, hit: 28 }, { x: 750, y: 112, hit: 28 }], names: [{ left: 784, right: 848, top: 135, bottom: 151 }] });
  assert.equal(shownIn(crowded), 12);

  // On a phone, moving the buy off the name would push the sell onto the event pin on the floor.
  const pin = { left: 276, right: 296, top: 226, bottom: 246 };
  const [pair, pairAt] = placedAt([[person(A, 0), 286, 108, 116], [person(B, 0, sell), 286, 108, 116]]);
  const phone = layoutBubbles(pair, pairAt, 320, 250, 44, { ...PHONE, pins: [{ x: 286, y: 90, hit: 44 }], floorPins: [{ x: 286, y: 236, hit: 20 }], names: [{ left: 254, right: 318, top: 146, bottom: 162 }] });
  assert.deepEqual([shownIn(phone), nobodyOn(pin, phone, 18)], [2, true]);
});

test("a sell with no spot beside own buys joins their +N, and a free one stands alone", () => {
  const buy = (index: number) => person(ME, index, { own: true }), sold = person(ME, 9, { ...sell, own: true });
  const [full, fullAt] = placedAt([...[82, 94, 106, 118].map((x, i) => [buy(i), x, 60, 70] as const), [sold, 106, 60, 70]]);
  const crowded = layoutBubbles(full, fullAt, 320, 310, 44, PHONE);
  assert.equal(shownIn(crowded), 5);
  assert.ok(crowded.find((bubble) => bubble.kind === "more")!.people.includes(sold));
  // A sell 81 px away leaves the five buys one by one.
  const [apart, apartAt] = placedAt([...[80, 89, 98, 107, 116].map((x, i) => [buy(i), x, 55, 60] as const), [sold, 179, 90, 110]]);
  assert.equal(layoutBubbles(apart, apartAt, 320, 310, 44, PHONE).filter((bubble) => bubble.kind === "person").length, 6);
});

test("sells beside own buys stay on the chart when two columns join, and when one fits by a pixel", () => {
  const buys = [[132, 37, 46], [144, 37, 46], [164, 90, 102]].map(([x, top, bottom], i) => [person(ME, i, { own: true }), x!, top!, bottom!] as const);
  const sellers = Array.from({ length: 10 }, (_, i) => [person(`0x${i.toString(16).padStart(64, "0")}`, 0, sell), 100, 90, 100] as const);
  const [joined, joinedAt] = placedAt([...buys, ...sellers, [person(A, 5, sell), 130, 37, 46]]);
  assert.equal(shownIn(layoutBubbles(joined, joinedAt, 600, 150, 20, NARROW)), 14);
  const [near, nearAt] = placedAt([...[117, 126, 135].map((x, i) => [person(ME, i, { own: true }), x, 37, 46] as const), [person(A, 0, sell), 100, 90, 100]]);
  const alone = layoutBubbles(near, nearAt, 600, 150, 20, NARROW);
  assert.equal(alone.filter((bubble) => bubble.kind === "person").length, 4, "one seller needs no room for a +N");
});

test("a sell pushed under its candle leaves an event pin on the plot's floor in the open", () => {
  const [both, bothAt] = placedAt([[person(ME, 0, { own: true }), 100, 60, 210], [person(ME, 0, { ...sell, own: true }), 100, 60, 210]]);
  const shown = layoutBubbles(both, bothAt, 320, 310, 44, { ...PHONE, floorPins: [{ x: 100, y: 296, hit: 20 }] });
  assert.equal(shown.length, 2);
  assert.ok(shown.every((bubble) => bubble.y + 22 <= 286), shown.map((bubble) => bubble.y).join());
});

test("crowded or covered, own trades keep a bubble and a growing +N stays off its neighbour", () => {
  const own = (index: number, side: Partial<Person> = {}) => person(ME, index, { ...side, own: true } as Partial<Extract<Person, { address: string }>>);
  const [row, rowAt] = placedAt([...[40, 89, 92, 108, 111, 114, 142].map((x, i) => [own(i, sell), x, 60, 66] as const), ...[138, 146].map((x, i) => [own(i), x, 60, 66] as const)]);
  assert.equal(shownIn(layoutBubbles(row, rowAt, 320, 200, 44, PHONE)), 9);

  const sellers = Array.from({ length: 9 }, (_, i) => [person(`0x${i.toString(16).padStart(64, "0")}`, 0, sell), 101, 66, 70] as const);
  const [wide, wideAt] = placedAt([...[91, 97, 103, 109].map((x, i) => [own(i), x, 66, 70] as const), ...sellers, [person(A, 9), 127, 140, 148]]);
  const grown = layoutBubbles(wide, wideAt, 600, 200, 20, { ...NARROW, topInset: 56 });
  assert.equal(shownIn(grown), 14);
  const boxes = grown.map((bubble) => box(bubble, 20));
  assert.ok(boxes.every((one, i) => boxes.every((other, j) => i === j || !overlaps(one, other))));

  const [covered, coveredAt] = placedAt([[own(0), 100, 86, 102]]);
  const signals = [{ x: 100, y: 68, hit: 44 }, { x: 100, y: 120, hit: 44 }];
  assert.equal(layoutBubbles(covered, coveredAt, 320, 200, 44, { ...PHONE, pins: signals, floorPins: [{ x: 130, y: 186, hit: 20 }] }).length, 1);
});

test("a covered wallet returns on resize and the dev control has its own row", () => {
  const people = [person(A, 0)];
  const options = { topInset: 32, pins: [{ x: 26, y: 58, hit: 44 }] };
  assert.deepEqual(layoutBubbles(people, place, 320, 100, 44, options), []);
  assert.equal(layoutBubbles(people, place, 320, 250, 44, options).length, 1);
  assert.equal(tradeMarkerInset(32, 1, 200, 44), 100);
  assert.equal(tradeMarkerInset(56, 1, 160, 44), 116);
  assert.equal(tradeMarkerInset(32, 0, 200, 44), 32);
});

test("a bar that fills the plot still fans its stack out on the plot instead of piling up", () => {
  // No room over the high or under the low: the stack hangs from the top edge, each bubble on its own spot.
  const tall = [person(A, 0, { high: 39.5, low: 0.5 }), person(B, 0, { high: 39.5, low: 0.5 }), person(C, 0, { high: 39.5, low: 0.5 })];
  const ys = layoutBubbles(tall, place, 1_000, 400, SIZE).map((bubble) => bubble.y);
  assert.equal(new Set(ys).size, 3);
  assert.ok(ys.every((y) => y >= 12 && y <= 388), ys.join());
  const protectedStack = layoutBubbles(tall, place, 1_000, 400, SIZE, {
    topInset: 32, pins: [{ x: 16, y: 76, hit: 44 }],
  });
  assert.equal(protectedStack.length, 1);
  assert.equal(protectedStack[0].kind, "more");
  assert.ok(Math.abs(protectedStack[0].y - 76) >= 22 + SIZE / 2);
  // A bar dragged above the plot still fans its stack out.
  const off = [person(A, 0, { high: 90, low: 60 }), person(B, 0, { high: 90, low: 60 }), person(C, 0, { high: 90, low: 60 })];
  assert.equal(new Set(layoutBubbles(off, place, 1_000, 400, SIZE).map((bubble) => bubble.y)).size, 3);
});

test("no profile shows an anonymous circle and a short address", () => {
  assert.deepEqual(personIdentity(A, null), { anonymous: true, name: "0xaaaa…aaaa", callsign: null, avatarUrl: null });
  assert.deepEqual(personIdentity(A, { callsign: "pilot", avatarUrl: null }), { anonymous: false, name: "@pilot", callsign: "pilot", avatarUrl: null });
});

test("only a real mouse press follows a bubble's link; touch, pen and screen readers open the card", () => {
  assert.equal(mousePress({ pointerType: "mouse", width: 1, height: 1, pressure: 0.5, buttons: 1 }), true);
  // Some desktop mice report no pressure, but a held button.
  assert.equal(mousePress({ pointerType: "mouse", width: 1, height: 1, pressure: 0, buttons: 1 }), true);
  assert.equal(mousePress({ pointerType: "mouse", width: 1, height: 1, pressure: 0, buttons: 0 }), false);
  assert.equal(mousePress({ pointerType: "touch", width: 20, height: 20, pressure: 0.5, buttons: 1 }), false);
  assert.equal(mousePress({ pointerType: "pen", width: 1, height: 1, pressure: 0.5, buttons: 1 }), false);
});

test("profiles build up from the lookup's answers, from the earliest trade they were returned for", () => {
  const empty = new Map();
  assert.equal(rememberProfiles(empty, [undefined, { bad: 1 }]), empty);
  const seen = rememberProfiles(empty, [{ [`${A}:${T0 + 5_000}`]: { callsign: "pilot", avatarUrl: "https://x/a.png" }, [`${B}:${T0}`]: null }]);
  assert.equal(profileAt(seen, A, T0 + 5_000)?.callsign, "pilot");
  assert.equal(profileAt(seen, A.toUpperCase().replace("0X", "0x"), T0 + 9_000)?.callsign, "pilot");
  // An older trade is not credited to a profile only known from a later one, and a wallet answered null stays anonymous.
  assert.equal(profileAt(seen, A, T0), null);
  assert.equal(profileAt(seen, B, T0), null);
  // The same answer again changes nothing; an earlier one widens it.
  assert.equal(rememberProfiles(seen, [{ [`${A}:${T0 + 5_000}`]: { callsign: "pilot", avatarUrl: "https://x/a.png" } }]), seen);
  const wider = rememberProfiles(seen, [{ profiles: { [`${A}:${T0}`]: { callsign: "pilot", avatarUrl: "https://x/a.png" } }, sellReturns: {} }]);
  assert.equal(profileAt(wider, A, T0)?.callsign, "pilot");
});

for (const size of [18, 20]) for (const count of [6, 120]) {
  test(`edge markers stay inside the plot without collisions (${size}px, ${count} traders)`, () => {
    const width = 318;
    const crowd = Array.from({ length: count }, (_, i) => person(`0x${i}`, i));
    const bubbles = layoutBubbles(crowd, one => ({ x: Number(one.address?.slice(2)) % 3 === 0 ? 1 : Number(one.address?.slice(2)) % 3 === 1 ? width - 1 : width - 30, top: 200, bottom: 250 }), width, 400, size);
    const boxes = bubbles.map(bubble => box(bubble, size));
    for (const rect of boxes) assert.ok(rect.left >= 0 && rect.right <= width, JSON.stringify(rect));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.equal(overlaps(boxes[i]!, boxes[j]!), false);
    assert.equal(bubbles.flatMap(bubble => bubble.kind === "more" ? bubble.people : [bubble.person]).length, count);
  });
}

test("trades in skipped intervals never attach to an earlier candle", () => {
  const sparse = [bar(0), bar(10)];
  const people = barPeople([trade(A, 0, "buy"), trade(B, 5, "sell"), trade(C, 10, "buy")], sparse, new Set(), undefined, "1m");
  assert.deepEqual(new Set(people.map(one => one.address)), new Set([A, C]));
});

test("a profile linked mid-candle cannot take credit for earlier trades", () => {
  const pilot = { callsign: "pilot", avatarUrl: null };
  const seen = rememberProfiles(new Map(), [{ [`${A}:${T0 + 5000}`]: pilot }]);
  const earlier = trade(A, 0, "sell", 5, ["deployer"]);
  const later = { ...trade(A, 0, "sell", 3, ["deployer"]), timestampMs: T0 + 9000 };
  const bubble = (trades: PersonTrade[]) => barPeople(trades, bars, new Set())[0]!;
  assert.equal(bubbleProfile(bubble([later, earlier]), seen, null), null);
  assert.equal(bubbleProfile(bubble([earlier, later]), seen, null), null);
  assert.equal(bubbleProfile(bubble([later]), seen, null)?.callsign, "pilot");
});

test("creator history respects event parts and public identity and execution dollars on overlap", () => {
  const first = { ...trade(A, 1, "sell", 5, ["deployer"]), id: "123:3:2:0" };
  const entry = {
    entry_id: "a:123:3:2:0", digest: "tx", timestamp_ms: T0 + MINUTE, side: "sell",
    actor: { type: "address", address: A, short: "0xaaaa…aaaa" }, usd: "0.00", quote_atoms: "1", coin_atoms: "2",
  } as const;
  const named = { ...entry, entry_id: "a:123:3:2:1", actor: {
    type: "account", callsign: "cat", avatar_url: null, display_name: null, x_handle: null, path: "/@cat", verified: false,
  } } as const;
  const trades = includeCreatorTrades([first], [
    entry, named, named, { ...entry, entry_id: "a:124:1:0:0", actor: { ...entry.actor, address: B } },
  ], A);
  const buy = trade(A, 3, "buy", 7, ["deployer", "whale"]);
  const mixed = [trade(B, 1, "buy"), ...trades, buy];
  assert.deepEqual(visibleTrades(mixed, false), [...trades, buy]);
  assert.equal(visibleTrades(mixed, true), mixed);
  assert.deepEqual(visibleTrades(mixed, true, false), [mixed[0]]);
  assert.deepEqual(visibleTrades(mixed, false, false), []);
  assert.equal(trades.length, 2);
  assert.equal(trades[0]?.id, first.id);
  assert.equal(tradeUsd(trades[0]!.usd), "<$0.01");
  assert.equal(includeCreatorTrades([first], [{ ...entry, usd: null }], A)[0]?.usd, null);
  const retained = retainCreatorTrades([], [first, trade(B, 1, "buy")]);
  assert.deepEqual(includeCreatorTrades([], [], A, retained), [first]);
  assert.equal(retainCreatorTrades(retained, [first]).length, 1);
  assert.equal(trades[1]?.address, null);
  assert.equal(trades[1]?.profile?.callsign, "cat");
  assert.equal(tradeUsd(trades[1]!.usd), "<$0.01");
  const ordered = barPeople([trade(B, 2, "buy"), ...trades, trade(ME, 0, "buy")], bars, new Set([ME]));
  assert.equal(ordered[0]!.own, true);
  assert.equal(ordered.length, 3);
  assert.equal(ordered[1]!.sells, 2);
  assert.equal(ordered[1]!.profile, undefined);
  const known = rememberProfiles(new Map(), [{ [`${A}:${T0}`]: { callsign: "cat", avatarUrl: null } }]);
  assert.equal(bubbleProfile(ordered[1]!, known, null), null, "an address-only history event stays anonymous");
  assert.equal(ordered[1]!.labels[0], "deployer");
  assert.equal(ordered.at(-1)!.address, B);
});

test("a dev pin under the chart's legend lifts over it; one clear of it, or a legend in its own pane, leaves it be", () => {
  const height = 300, floor = height - DEV_PIN - 4;
  const legend = { right: 120, top: 268 };
  const pin = (x: number, box: typeof legend | null = legend) => devPinTop([{ x, top: 200, bottom: 240 }], x, pinFloor(box, x, height));
  assert.equal(pin(60), legend.top - 2 - DEV_PIN, "stands just over the legend, below its candle");
  assert.ok(pin(60)! >= 240, "still clear of the candle");
  assert.ok(pin(100 + DEV_PIN)! < floor, "half a pin past the legend's edge still stands over it");
  assert.equal(pin(140), floor, "clear of the legend: on the floor");
  assert.equal(pin(60, null), floor, "no legend: on the floor");
  assert.ok(devPinTop([{ x: 60, top: 200, bottom: 250 }], 60, pinFloor(legend, 60, height))! + DEV_PIN <= 200, "a candle reaching down to the legend lifts the pin over the candle");
  assert.equal(pin(60, { right: 120, top: height + 4 }), floor, "a legend below the price pane is no obstacle");
});

test("a dev pin sits on the floor under its candles, lifts over candles that reach the floor, or stays off", () => {
  const height = 300, floor = height - DEV_PIN - 4;
  const at = (top: number, bottom: number, x = 50) => ({ x, top, bottom });
  assert.equal(devPinTop([at(40, 120)], 50, height), floor, "clear of the candle: on the floor");
  const lifted = devPinTop([at(180, 290)], 50, height, 24)!;
  assert.ok(lifted + DEV_PIN < 180, "lifted wholly above the candle's high");
  assert.ok(lifted >= 24, "below the top inset");
  assert.equal(devPinTop([at(30, 290)], 50, height, 24), null, "a candle spanning the plot leaves no room: no pin");
  // A neighbour the 20px pin overlaps counts too, a candle farther away does not.
  assert.ok(devPinTop([at(40, 120), at(150, 290, 58)], 50, height)! + DEV_PIN < 150, "lifted over a tall neighbour");
  assert.equal(devPinTop([at(40, 120), at(150, 290, 80)], 50, height), floor, "a candle clear of the pin leaves it on the floor");
  // The pin never covers a candle it spans, wherever the candles fall.
  let seed = 3;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  for (let round = 0; round < 500; round++) {
    const spans = Array.from({ length: 5 }, (_, i) => {
      const top = random() * height;
      return at(top, top + random() * (height - top), 30 + i * (4 + random() * 12));
    });
    const y = devPinTop(spans, 54, height, 10, 2);
    if (y === null) continue;
    for (const span of spans.filter(span => Math.abs(span.x - 54) < DEV_PIN / 2 + 2 + 2)) {
      assert.ok(y + DEV_PIN <= span.top || y >= span.bottom, `${span.top}-${span.bottom} → ${y}`);
    }
  }
});

test("a trader who takes their name back is forgotten, and a time before their link says nothing", () => {
  const cat = { callsign: "cat", avatarUrl: null };
  const named = { [`${A}:${T0 + 100}`]: cat }, before = { [`${A}:${T0}`]: null }, withdrawn = { [`${A}:${T0 + 200}`]: null };
  const seen = rememberProfiles(new Map(), [named, before]);
  assert.deepEqual(profileAt(seen, A, T0 + 200), cat, "nobody was named before the link");
  const forgotten = rememberProfiles(seen, [named, before, withdrawn]);
  assert.equal(profileAt(forgotten, A, T0 + 200), null);
  assert.equal(rememberProfiles(forgotten, [named, before, withdrawn]), forgotten, "the older cached answer does not bring the name back");
  assert.deepEqual(profileAt(rememberProfiles(forgotten, [withdrawn, named]), A, T0 + 200), cat, "a later answer names them again");
});

test("an open list drops a name the history has taken back, and shows whose trades they are now", () => {
  const cat = { address: null, profile: { callsign: "cat", avatarUrl: null } } as const;
  const sale = (address: string, id: string, usd: number) => ({ ...trade(address, 1, "sell", usd), id });
  const [first, second] = [sale(A, "1", 5), sale(B, "2", 7)];
  const draw = (...trades: PersonTrade[]) => barPeople(trades, bars, new Set());
  const other = draw(sale(C, "3", 1))[0]!;
  const rows = [draw({ ...first, ...cat }, { ...second, ...cat })[0]!, other];
  assert.equal(rows[0]!.sold, 12, "two wallets under one name");
  assert.equal(currentRows(rows, [...draw({ ...first, ...cat }, { ...second, ...cat }), other]), rows, "nothing taken back");
  assert.equal(currentRows(rows, []), rows, "trades the chart no longer holds");
  const now = currentRows(rows, draw(first, second));
  assert.deepEqual(now.map(({ address, sold }) => [address, sold]).sort(), [[A, 5], [B, 7], [C, 1]], "each wallet with its own trades");
  assert.equal(currentRows(now, draw(second)), now, "still so once one of them is gone");
  const third = sale(A, "4", 2);
  const beside = currentRows([rows[0]!, draw(third)[0]!], draw(first, second, third));
  assert.deepEqual(beside.map(({ address, sold }) => [address, sold]).sort(), [[A, 7], [B, 7]], "a wallet already listed is not counted twice");
  // The launch's own history says it on the trade instead.
  const named = draw(first);
  const hidden = currentRows(named, draw({ ...first, anonymous: true }));
  assert.equal(bubbleProfile(hidden[0]!, new Map([[A, { profile: cat.profile, sinceMs: 0 }]]), null), null);
  assert.equal(currentRows(hidden, draw({ ...first, anonymous: true })), hidden);
});
