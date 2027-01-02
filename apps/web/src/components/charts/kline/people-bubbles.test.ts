import assert from "node:assert/strict";
import test from "node:test";
import type { Bar } from "./kline-model.ts";
import { edgePriceBoxes, dueAgain, namedFaces, DEV_PIN, GAP, MERGE_BARS, MOST_MARKS, devPinTop, pinFloor, visibleTrades, retainCreatorTrades, includeCreatorTrades, barPeople, bubbleFootroom, bubbleHeadroom, layoutBubbles, tradeMarkerInset, mousePress, personIdentity, personTrades, profileAt, bubbleProfile, currentRows, rememberProfiles, RING, tradeTotals, tradeUsd, type Bubble, type Person, type PersonTrade } from "./people-bubbles.ts";

import { isActivityTrade, parseClassifiedActivityPage } from "@blast/core/modules/launchpad-contract/activity.ts";
import { classifiedActivityBody } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/activity-fixtures.ts";
import { COIN_FIXTURE } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";

const MINUTE = 60_000;
const T0 = 1_795_188_300_000;
const A = `0x${"a".repeat(64)}`, B = `0x${"b".repeat(64)}`, C = `0x${"c".repeat(64)}`, D = `0x${"d".repeat(64)}`, ME = `0x${"f".repeat(64)}`;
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
  ({ address, bar: T0 + minute * MINUTE, side: "buy", high: 20, low: 10, bought: 1, sold: null, buys: 1, sells: 0, labels: [], own: false, followed: false, firstMs: T0 + minute * MINUTE, lastMs: T0 + minute * MINUTE, trades: [], ...extra });
const SIZE = 24;
/** Empty px between a bubble (ring included) and the price at y `price` under it, or over it for `under`. */
const gapOver = (y: number, price: number) => price - (y + SIZE / 2 + RING);
const gapUnder = (y: number, price: number) => (y - SIZE / 2 - RING) - price;
const CLEAR = SIZE * GAP;
const sell = { side: "sell", buys: 0, sells: 1, bought: null, sold: 1 } as const;

test("zoomed in, a sell floats a quarter bubble over its bar's high and a buy the same gap under its low", () => {
  const bubbles = layoutBubbles([person(A, 0), person(B, 30), person(C, 60, sell)], place, 1_000, 400, SIZE);
  assert.equal(bubbles.length, 3);
  const y = (address: string) => bubbles.find((bubble) => bubble.people[0]!.address === address)!.y;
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

test("a bar at the top of the plot puts its mark the same gap under the low instead", () => {
  const [mark] = layoutBubbles([person(A, 0, { ...sell, high: 39.5, low: 30 })], place, 1_000, 400, SIZE);
  assert.ok(gapUnder(mark!.y, px(30)) >= CLEAR, String(mark!.y));
});

test("the chart keeps room for one mark and its gap over the highest price, under the legends", () => {
  // A bar whose high sits the headroom below the legends' inset gets its mark above it, not under.
  const inset = 20, high = 40 - (inset + bubbleHeadroom(SIZE)) / 10;
  const [mark] = layoutBubbles([person(A, 0, { ...sell, high, low: high - 1 })], place, 1_000, 400, SIZE, { topInset: inset });
  assert.ok(mark!.y - SIZE / 2 >= inset && gapOver(mark!.y, px(high)) >= CLEAR, String(mark!.y));
});

test("on a 390 px phone a counted sell stands over the highest price and a counted buy under the lowest", () => {
  const face = 18, hit = 44, inset = 56, height = 520, room = bubbleHeadroom(face, hit);
  assert.equal(room, 49);
  const top = inset + room, bottom = height - room;
  const many = [person(A, 0, { ...sell, sells: 12, sold: 900 }), person(B, 0, { buys: 12, bought: 900 })];
  const marks = layoutBubbles(many, () => ({ x: 195, top, bottom }), 390, height, hit, { faceSize: face, topInset: inset, most: MOST_MARKS.narrow, spans: [{ x: 195, top, bottom }] });
  const y = (side: "buy" | "sell") => marks.find((mark) => mark.side === side)!.y;
  assert.ok(y("sell") - hit / 2 >= inset && y("sell") + face / 2 + RING + face * GAP <= top, String(y("sell")));
  assert.ok(y("buy") + hit / 2 <= height && y("buy") - face / 2 - RING - face * GAP >= bottom, String(y("buy")));
});

/** Px of a price as the chart writes it. */
const WIDE = { high: 46, low: 46 };

test("no mark or its dollars covers the price the chart writes at its highest and lowest candle", () => {
  for (const [size, face, width] of [[28, 28, 900], [44, 18, 390]] as const) {
    const inset = 20, height = 400, room = bubbleHeadroom(face, size), top = inset + room, bottom = height - bubbleFootroom(face, size);
    const spans = [{ x: 200, top, bottom: top + 40 }, { x: 260, top: bottom - 40, bottom }];
    const prices = edgePriceBoxes(spans, width, WIDE);
    const crowd = [person(A, 0, { ...sell, sold: 5_000 }), person(B, 1, { bought: 5_000 })];
    const options = { faceSize: face, topInset: inset, spans, prices };
    const marks = layoutBubbles(crowd, ({ bar }) => spans[(bar - T0) / MINUTE]!, width, height, size, options);
    assert.equal(everyone(marks), 2);
    for (const mark of marks) {
      const span = spans[mark.side === "sell" ? 0 : 1]!;
      assert.ok(mark.side === "sell" ? mark.y < span.top : mark.y > span.bottom, `the ${mark.side} keeps its own side`);
      const { dollars } = mark;
      const drawn = [{ left: mark.x - face / 2 - RING, right: mark.x + face / 2 + RING, top: mark.y - face / 2 - RING, bottom: mark.y + face / 2 + RING },
        ...dollars ? [{ left: dollars.left, right: dollars.left + dollars.width, top: dollars.top, bottom: dollars.top + 14 }] : []];
      for (const price of prices) assert.ok(!drawn.some((one) => overlaps(one, price)), `${face}px ${mark.side}`);
    }
  }
  // A plot with room for nothing else: the trade shows.
  const flat = [{ x: 50, top: 20, bottom: 40 }];
  assert.equal(everyone(layoutBubbles([person(A, 0)], () => flat[0]!, 100, 78, 28, { spans: flat, prices: edgePriceBoxes(flat, 100, WIDE) })), 1);
});

test("a neighbour's dollars leave their side for the price, and so does its count on a phone", () => {
  const spans = [{ x: 170, top: 116, bottom: 160 }, { x: 200, top: 104, bottom: 200 }], prices = edgePriceBoxes(spans, 900, WIDE).slice(0, 1);
  const one = (extra: Parameters<typeof person>[2], size: number, face: number, drawn: typeof prices) => layoutBubbles([person(A, 0, { ...sell, ...extra })], () => spans[0]!, 900, 400, size, { faceSize: face, spans, prices: drawn })[0]!;
  assert.equal(one({ sold: 5_000 }, 28, 28, []).dollars?.at, "right");
  assert.equal(one({ sold: 5_000 }, 28, 28, prices).dollars?.at, "left");
  // The count reaches past the ring, up to the price: the face steps up until both are clear.
  const near = [{ left: 183, right: 240, top: 86, bottom: 100 }];
  const free = one({ sells: 12, sold: 500 }, 44, 18, []), met = one({ sells: 12, sold: 500 }, 44, 18, near);
  assert.ok(free.y + 11 > 86, "it would stand beside the price");
  assert.ok(met.y + 11 <= 86, String(met.y));
});

test("the prices at the highest and lowest candle stand where the chart writes them", () => {
  const spans = [{ x: 40, top: 50, bottom: 90 }, { x: 180, top: 70, bottom: 120 }];
  assert.deepEqual(edgePriceBoxes(spans, 200, { high: 60, low: 30 }), [{ left: 40, right: 110, top: 36, bottom: 50 }, { left: 140, right: 180, top: 120, bottom: 134 }]);
  // The library names a candle the plot's left edge cuts too.
  assert.equal(edgePriceBoxes([{ x: -5, top: 0, bottom: 60 }, ...spans], 200, WIDE)[0]!.left, -5);
  assert.deepEqual(edgePriceBoxes([], 200, WIDE), []);
});

test("a buyer and a seller on one busy bar split: the buy under the low, the sell over the high", () => {
  const marks = layoutBubbles([person(A, 0), person(B, 0, { ...sell, sells: 2, sold: 5 })], place, 1_000, 400, SIZE);
  const y = (side: "buy" | "sell") => marks.find((mark) => mark.side === side)!.y;
  assert.ok(gapUnder(y("buy"), px(10)) >= CLEAR, String(y("buy")));
  assert.ok(gapOver(y("sell"), px(20)) >= CLEAR, String(y("sell")));
});

test("a wide candle next to a mark counts as under it when the chart is zoomed in", () => {
  // The neighbour sits 30 px away: out of reach of a 24 px face on thin candles, under it once candles are 40 px wide.
  const tall = [{ x: 130, top: px(30), bottom: px(25) }];
  const thin = layoutBubbles([person(A, 10, sell)], place, 1_000, 400, SIZE, { spans: tall, halfBar: 2 })[0]!;
  const wide = layoutBubbles([person(A, 10, sell)], place, 1_000, 400, SIZE, { spans: tall, halfBar: 20 })[0]!;
  assert.ok(thin.y > px(30), String(thin.y));
  assert.ok(gapOver(wide.y, px(30)) >= CLEAR, String(wide.y));
});

const addresses = (mark: Bubble) => mark.people.map((one) => one.address);

test("traders close together share one face, the one with the most dollars, and one count", () => {
  // 10 px apart with 24 px faces: all within two faces of the biggest.
  const crowd = [person(A, 10, { bought: 150 }), person(B, 11, { bought: 900, buys: 2 }), person(C, 13, { bought: 200 })];
  const [mark, ...rest] = layoutBubbles(crowd, place, 1_000, 400, SIZE);
  assert.equal(rest.length, 0);
  assert.deepEqual(addresses(mark!), [B, C, A], "the biggest first, and everyone is in the list");
  assert.deepEqual(tradeTotals(mark!.people), { trades: 4, usd: 1_250, unsized: 0 });
  assert.equal(mark!.x, 110, "the mark stands on the biggest trade's candle");
  // Two faces apart, each has its own.
  assert.equal(layoutBubbles([person(A, 0), person(B, 5)], place, 1_000, 400, SIZE).length, 2);
});

test("one trader's trades close together are one entry, so the face with the most dollars counts them all", () => {
  const twice = [person(A, 0, { bought: 300 }), person(A, 2, { bought: 300 }), person(B, 1, { bought: 400 })];
  const [mark] = layoutBubbles(twice, place, 1_000, 400, SIZE);
  assert.deepEqual(addresses(mark!), [A, B]);
  assert.deepEqual([mark!.people[0]!.bought, mark!.people[0]!.buys], [600, 2]);
  const linked = (first: boolean) => layoutBubbles([person(A, 0, { followed: first }), person(A, 2, { followed: true })], place, 1_000, 400, SIZE)[0]!.people[0]!.followed;
  assert.deepEqual([linked(true), linked(false)], [true, false], "a trade from before the wallet had its name is not told as a followed person's");
});

test("the trader with the most dollars has the face, also next to someone the viewer follows", () => {
  const [mark] = layoutBubbles([person(A, 0, { bought: 9_000 }), person(B, 1, { bought: 120, followed: true })], place, 1_000, 400, SIZE);
  assert.deepEqual(addresses(mark!), [A, B]);
  assert.equal(mark!.people[1]!.followed, true, "the card still says who is followed");
});

test("the viewer's and the dev's trades keep marks of their own, nearest the candle", () => {
  const dev = person(D, 0, { labels: ["deployer"] });
  const crowd = [person(A, 0, { bought: 5_000 }), person(ME, 0, { own: true }), dev, person(B, 0)];
  const marks = layoutBubbles(crowd, place, 1_000, 500, SIZE).toSorted((a, b) => a.y - b.y);
  assert.deepEqual(marks.map(addresses), [[ME], [D], [A, B]], "the crowd stands outside both");
  assert.ok(gapUnder(marks[0]!.y, px(10)) < CLEAR + 1);
});

test("a trade of unknown size is drawn and counted apart from the dollars", () => {
  const unknown = person(A, 0, { bought: null, trades: [trade(A, 0, "buy", null), trade(A, 0, "buy", 40)], buys: 2 });
  const [mark] = layoutBubbles([unknown, person(B, 0, { bought: 100 })], place, 1_000, 400, SIZE);
  assert.deepEqual(tradeTotals(mark!.people), { trades: 3, usd: 140, unsized: 1 });
  assert.deepEqual(addresses(mark!), [B, A]);
});

const manyPeople = (count: number, spacing: number, extra: (index: number) => Partial<Extract<Person, { address: string }>> = () => ({})) =>
  Array.from({ length: count }, (_, index) => person(`0x${index.toString(16).padStart(64, "0")}`, index * spacing, { bought: 100 + index, ...extra(index) }));
const everyone = (marks: readonly Bubble[]) => marks.flatMap((mark) => mark.people).length;

test("a busy chart shows at most 20 marks on a computer and 10 on a phone, the biggest, and loses nobody", () => {
  const crowd = manyPeople(60, 6, (index) => index % 2 ? { ...sell, sold: 100 + index } : {});
  const wide = layoutBubbles(crowd, place, 4_000, 400, 22);
  assert.equal(wide.length, MOST_MARKS.wide);
  assert.equal(everyone(wide), 60);
  assert.ok(wide.some((mark) => mark.people.some((one) => one.sold === 159)) && wide.some((mark) => mark.people[0]!.sold === 159), "the biggest keeps its face");
  const narrow = layoutBubbles(crowd, place, 4_000, 400, 44, { faceSize: 18, most: MOST_MARKS.narrow });
  assert.equal(narrow.length, MOST_MARKS.narrow);
  assert.equal(everyone(narrow), 60);
  // Own trades count toward the most, and never join someone else's mark.
  const mine = layoutBubbles([...crowd, ...manyPeople(30, 12, () => ({ address: ME, own: true }))], place, 4_000, 400, 22);
  assert.ok(mine.length <= MOST_MARKS.wide);
  assert.ok(mine.every((mark) => new Set(mark.people.map((one) => one.own)).size === 1));
});

test("a mark that took in others past the limit stands at a candle of the trader whose face it wears", () => {
  // Ten small buyers on one candle outweigh one trader further on, who still has the most dollars of them all.
  const crowd = Array.from({ length: 10 }, (_, index) => person(`0x${index + 1}00`, 10, { bought: 100 }));
  const far = [person("0xb16", 30, { bought: 900 }), person("0xfa5", 80, { bought: 5_000 })];
  const marks = layoutBubbles([...crowd, ...far], place, 1_000, 400, SIZE, { most: 2 });
  assert.equal(marks.length, 2);
  const joined = marks.find((mark) => mark.people.length === 11)!;
  assert.deepEqual([addresses(joined)[0], joined.x], ["0xb16", 300]);
});

test("marks come left to right, so the Tab key walks the chart", () => {
  const marks = layoutBubbles([person(A, 60, { own: true }), person(B, 5), person(C, 30, { bought: 9_000 })], place, 1_000, 400, SIZE);
  assert.deepEqual(marks.map(({ x }) => x), [50, 300, 600]);
});

test("the marks need nothing Safari 16 lacks", (t) => {
  t.mock.method(Map, "groupBy", () => { throw new Error("not in Safari 16"); });
  t.mock.method(Object, "groupBy", () => { throw new Error("not in Safari 16"); });
  assert.equal(layoutBubbles([person(A, 0), person(B, 1)], place, 1_000, 400, SIZE)[0]!.people.length, 2);
});

test("scrolling the chart moves the marks and regroups none", () => {
  const crowd = manyPeople(40, 2);
  const keys = (shift: number) => layoutBubbles(crowd, (one) => ({ ...place(one), x: place(one).x + shift }), 2_000, 400, SIZE).map((mark) => mark.key).sort();
  assert.deepEqual(keys(100), keys(337.4));
});

/** What a mark covers on the plot: its face, ring and count. */
const box = ({ x, y }: Pick<Bubble, "x" | "y">, size: number) =>
  ({ left: x - size / 2 - RING, right: x + size / 2 + RING, top: y - size / 2 - RING, bottom: y + size / 2 + RING });
const labelBox = ({ dollars }: Bubble) => dollars && { left: dollars.left, right: dollars.left + dollars.width, top: dollars.top, bottom: dollars.top + 14 };
const overlaps = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test("no mark or dollars cover a candle, a name or each other, and nobody goes missing, however the trades fall", () => {
  let seed = 7, labels = 0;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  for (let round = 0; round < 300; round++) {
    const [face, size, most] = round % 2 ? [18, 44, MOST_MARKS.narrow] : [22, 22, MOST_MARKS.wide];
    // From a phone's 300 px up.
    const spacing = 5 + Math.floor(random() * 9), width = spacing * 60, height = 400, halfBar = Math.min(6, spacing / 3);
    // Candles that walk across the middle of the plot, as a chart's own scale draws them.
    let middle = 20;
    const candles = Array.from({ length: 60 }, () => {
      middle = Math.min(26, Math.max(14, middle + random() * 3 - 1.5));
      return { high: middle + random() * 2, low: middle - random() * 2 };
    });
    const spans = candles.map(({ high, low }, index) => ({ x: index * spacing, top: px(high), bottom: px(low) }));
    const crowd = Array.from({ length: 20 + Math.floor(random() * 180) }, (_, index) => {
      const at = Math.floor(random() * 60), usd = 100 + random() ** 4 * 9_000;
      return person(`0x${index.toString(16).padStart(64, "0")}`, at, {
        ...random() < .5 ? { ...sell, sold: usd } : { bought: usd }, ...candles[at]!, own: random() < .03, labels: random() < .02 ? ["deployer"] : [],
      });
    });
    const names = [{ left: width - 64, right: width, top: 100, bottom: 116 }];
    const marks = layoutBubbles(crowd, (one) => spans[(one.bar - T0) / MINUTE]!, width, height, size, { faceSize: face, most, topInset: 20, spans, names, halfBar });
    assert.ok(marks.length <= most, `round ${round}: ${marks.length} marks`);
    assert.equal(new Set(marks.map((mark) => mark.key)).size, marks.length, `round ${round}: one key each`);
    const counted = marks.flatMap((mark) => mark.people).reduce((sum, one) => sum + one.buys + one.sells, 0);
    assert.equal(counted, crowd.length, `round ${round}: every trade is in a mark`);
    const boxes = [...marks.map((mark) => box(mark, face)), ...marks.flatMap((mark) => labelBox(mark) ?? [])];
    labels += boxes.length - marks.length;
    for (const [index, one] of boxes.entries()) {
      assert.ok(one.top >= 0 && one.bottom <= height && one.left >= 0 && one.right <= width, `round ${round}: on the plot`);
      for (const other of boxes.slice(index + 1)) assert.ok(!overlaps(one, other), `round ${round}: marks or dollars overlap`);
      for (const span of spans) assert.ok(!overlaps(one, { left: span.x - halfBar, right: span.x + halfBar, top: span.top, bottom: span.bottom }), `round ${round}: a candle is covered`);
    }
  }
  assert.ok(labels > 100, `dollars were drawn in the crowd: ${labels}`);
});

test("dollars stand beside a face from $1,000: right, else left, else outside, else nowhere", () => {
  const lone = (usd: number, drawn = {}) => layoutBubbles([person(A, 30, { bought: usd })], place, 1_000, 400, SIZE, drawn)[0]!;
  assert.equal(lone(999.99).dollars, null);
  const right = lone(1_000);
  assert.equal(right.dollars?.text, "$1K");
  assert.ok(right.dollars!.left > right.x + SIZE / 2);
  const wall = (from: number, to: number) => Array.from({ length: (to - from) / 4 }, (_, index) => ({ x: from + index * 4, top: px(12), bottom: px(1) }));
  const left = lone(1_000, { spans: wall(320, 360) });
  assert.ok(left.dollars!.left + left.dollars!.width < left.x - SIZE / 2, "a candle to the right sends them left");
  const under = lone(1_000, { spans: [...wall(320, 360), ...wall(244, 284)] });
  assert.ok(under.dollars!.top > under.y + SIZE / 2, "candles on both sides send them past the face");
  assert.equal(lone(1_000, { spans: [...wall(320, 360), ...wall(244, 284)], floorPins: [{ x: 300, y: 350, hit: 20 }] }).dollars, null);
});

test("dollars keep the same gap from their face on every side, however long they are", () => {
  const wall = (from: number, to: number) => Array.from({ length: (to - from) / 4 }, (_, index) => ({ x: from + index * 4, top: px(12), bottom: px(1) }));
  for (const usd of [1_000, 4_900, 12_000, 345_600, 1_250_000]) {
    const mark = (drawn = {}) => layoutBubbles([person(A, 30, { bought: usd })], place, 1_000, 400, SIZE, drawn)[0]!;
    const right = mark(), left = mark({ spans: wall(320, 370) }), ring = SIZE / 2 + RING;
    assert.deepEqual([right, left].map(({ dollars }) => dollars?.at), ["right", "left"], String(usd));
    assert.deepEqual([right.dollars!.left - (right.x + ring), left.x - ring - (left.dollars!.left + left.dollars!.width)], [4, 4], String(usd));
  }
  const past = layoutBubbles([person(A, 30, { bought: 1_000 })], place, 1_000, 400, SIZE, { spans: [...wall(320, 370), ...wall(230, 284)] })[0]!;
  assert.deepEqual([past.dollars?.at, past.dollars!.top - (past.y + SIZE / 2 + RING)], ["past", 4]);
  // Bold 12 px text: a "K" or an "M" is wider than a figure, and the box is never narrower than its text.
  assert.ok(layoutBubbles([person(A, 30, { bought: 1_250_000 })], place, 1_000, 400, SIZE)[0]!.dollars!.width >= 4 * 7.5 + 4 + 11);
});

test("no mark covers a key level's name, a signal pin or an event pin while there is room past it", () => {
  // Read off a real chart: "Your entry" sits just under the newest candle, on the trader's own buys.
  const entry = { left: 767, right: 831, top: 206, bottom: 222 };
  const at = () => ({ x: 799, top: 194, bottom: 202 });
  const mine = [person(ME, 0, { own: true }), person(ME, 0, { ...sell, own: true })];
  for (const [size, options] of [[22, { topInset: 28 }], [44, { topInset: 28, faceSize: 18, most: MOST_MARKS.narrow }]] as const) {
    const face = "faceSize" in options ? options.faceSize : size;
    const covering = (names: (typeof entry)[]) => layoutBubbles(mine, at, 833, 300, size, { ...options, names }).filter((mark) => names.some((name) => overlaps(box(mark, face), name)));
    assert.ok(layoutBubbles(mine, at, 833, 300, size, options).some((mark) => overlaps(box(mark, face), entry)), "without the names, the buy lands on the name");
    assert.deepEqual(covering([entry]), []);
    assert.deepEqual(covering([{ ...entry, top: 174, bottom: 190 }]), [], "a name over the candle moves the sell");
    // No room past the name: the trade still shows.
    assert.equal(everyone(layoutBubbles(mine, at, 833, 232, size, { ...options, names: [entry] })), 2);
  }
  const pinned = layoutBubbles([person(A, 0)], () => ({ x: 100, top: 60, bottom: 100 }), 320, 310, 44, { faceSize: 18, pins: [{ x: 100, y: 122, hit: 44 }], floorPins: [{ x: 100, y: 296, hit: 20 }] })[0]!;
  assert.ok(pinned.y - 22 >= 144 && pinned.y + 22 <= 286, String(pinned.y));
});

test("a mark with no room past a line's name stands beside it, clear of the candles there, and covers it only when that is full", () => {
  // The all-time high's name and the chart high's, a row each, at the highest candle near the right edge.
  const names = [{ left: 740, right: 831, top: 49, bottom: 65 }, { left: 750, right: 831, top: 67, bottom: 83 }];
  const spans = [{ x: 700, top: 120, bottom: 200 }, { x: 760, top: 75, bottom: 390 }, { x: 800, top: 100, bottom: 200 }];
  const seller = person(A, 0, { ...sell, sold: 900, sells: 3 });
  const options = { topInset: 28, spans, halfBar: 4 };
  const drawn = (mark: { x: number; y: number }) => ({ left: mark.x - SIZE / 2 - RING, right: mark.x + SIZE / 2 + RING, top: mark.y - SIZE / 2 - RING, bottom: mark.y + SIZE / 2 + RING });
  const [mark] = layoutBubbles([seller], () => spans[1]!, 833, 400, SIZE, { ...options, names });
  for (const name of names) assert.ok(!overlaps(drawn(mark!), name), JSON.stringify(mark));
  assert.ok(Math.abs(mark!.x - 760) <= 132);
  for (const { x, top, bottom } of spans) assert.ok(!overlaps(drawn(mark!), { left: x - 4, right: x + 4, top, bottom }), "no candle under it");
  const wall = { left: 0, right: 833, top: 0, bottom: 400 };
  assert.equal(everyone(layoutBubbles([seller], () => spans[1]!, 833, 400, SIZE, { ...options, names: [wall] })), 1, "no room at all: the trades show");
});

test("a name over the newest candles sends a group's sell to another of its candles, not to the other side", () => {
  const crowd = [person(A, 97, { ...sell, sold: 900 }), person(B, 94, { ...sell, sold: 300 })];
  const [free] = layoutBubbles(crowd, place, 1_000, 400, SIZE, { topInset: 150 });
  assert.equal(free!.x, 970);
  const [mark] = layoutBubbles(crowd, place, 1_000, 400, SIZE, { topInset: 150, names: [{ left: 960, right: 1_000, top: 175, bottom: 191 }] });
  assert.equal(mark!.x, 940);
  assert.ok(gapOver(mark!.y, px(20)) >= CLEAR && gapOver(mark!.y, px(20)) < CLEAR + 1, String(mark!.y));
});

test("a short touch plot keeps every trade reachable, 44 px apart", () => {
  const mine = [0, 1].flatMap((minute) => [person(ME, minute, { own: true, high: 31, low: 30.5 }), person(ME, minute, { ...sell, own: true, high: 31, low: 30.5 })]);
  for (const height of [310, 200, 150]) {
    const marks = layoutBubbles([...mine, person(A, 0), person(B, 0, sell)], place, 320, height, 44, { topInset: 32, faceSize: 18, most: MOST_MARKS.narrow });
    const ys = marks.map((mark) => mark.y).sort((a, b) => a - b);
    assert.ok(ys.every((y, index) => y >= 54 && y <= height - 22 && (!index || y - ys[index - 1]! >= 44)), `${height}: ${ys.join()}`);
    const counted = marks.flatMap((mark) => mark.people).reduce((sum, one) => sum + one.buys + one.sells, 0);
    assert.equal(counted, 6, `${height}: every trade is in a mark`);
  }
});

test("a candle that fills the plot still shows its trades, each mark on its own place", () => {
  const tall = [person(A, 0, { high: 39.5, low: .5 }), person(ME, 0, { high: 39.5, low: .5, own: true }), person(B, 0, { ...sell, high: 39.5, low: .5 })];
  const marks = layoutBubbles(tall, place, 1_000, 400, SIZE);
  assert.equal(everyone(marks), 3);
  assert.ok(marks.every((one, index) => marks.slice(index + 1).every((other) => !overlaps(box(one, SIZE), box(other, SIZE)))));
});

test("trades off the plot draw nothing, a plot too short for a mark draws none, and the dev control has its own row", () => {
  assert.deepEqual(layoutBubbles([person(A, 200)], place, 1_000, 400, SIZE), []);
  assert.deepEqual(layoutBubbles([person(A, 0)], place, 320, 60, 44, { topInset: 32 }), []);
  assert.equal(layoutBubbles([person(A, 0)], place, 320, 250, 44, { topInset: 32 }).length, 1);
  assert.equal(tradeMarkerInset(32, 1, 200, 44), 100);
  assert.equal(tradeMarkerInset(56, 1, 160, 44), 116);
  assert.equal(tradeMarkerInset(32, 0, 200, 44), 32);
});

test("a run of trades is a followed person's only when its first trade is", () => {
  const people = (since: number) => barPeople([trade(A, 0, "buy"), trade(A, 1, "buy")], bars, new Set(), undefined, undefined, ({ timestampMs }) => timestampMs >= since);
  assert.deepEqual(people(0).map(({ followed }) => followed), [true]);
  assert.deepEqual(people(T0 + 60_000).map(({ followed }) => followed), [false], "the wallet was linked midway: its mark stays unnamed");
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

const READ = 1_000_000;
/** The lookup's answers, all read at one time. */
const said = (...answers: unknown[]) => saidAt(READ, ...answers);
const saidAt = (dataUpdatedAt: number, ...answers: unknown[]) => answers.map(data => ({ data, dataUpdatedAt }));

test("profiles build up from the lookup's answers, from the earliest trade they were returned for", () => {
  const empty = new Map();
  assert.equal(rememberProfiles(empty, said(undefined, { bad: 1 })), empty);
  const seen = rememberProfiles(empty, said({ [`${A}:${T0 + 5_000}`]: { callsign: "pilot", avatarUrl: "https://x/a.png" }, [`${B}:${T0}`]: null }));
  assert.equal(profileAt(seen, A, T0 + 5_000)?.callsign, "pilot");
  assert.equal(profileAt(seen, A.toUpperCase().replace("0X", "0x"), T0 + 9_000)?.callsign, "pilot");
  // An older trade is not credited to a profile only known from a later one, and a wallet answered null stays anonymous.
  assert.equal(profileAt(seen, A, T0), null);
  assert.equal(profileAt(seen, B, T0), null);
  // The same answer again changes nothing; an earlier one widens it.
  assert.equal(rememberProfiles(seen, said({ [`${A}:${T0 + 5_000}`]: { callsign: "pilot", avatarUrl: "https://x/a.png" } })), seen);
  const wider = rememberProfiles(seen, said({ profiles: { [`${A}:${T0}`]: { callsign: "pilot", avatarUrl: "https://x/a.png" } }, sellReturns: {} }));
  assert.equal(profileAt(wider, A, T0)?.callsign, "pilot");
});

for (const size of [18, 22]) for (const count of [6, 120]) {
  test(`edge markers stay inside the plot without collisions (${size}px, ${count} traders)`, () => {
    const width = 318;
    const crowd = Array.from({ length: count }, (_, i) => person(`0x${i}`, i));
    const bubbles = layoutBubbles(crowd, one => ({ x: Number(one.address?.slice(2)) % 3 === 0 ? 1 : Number(one.address?.slice(2)) % 3 === 1 ? width - 1 : width - 30, top: 200, bottom: 250 }), width, 400, size);
    const boxes = bubbles.map(bubble => box(bubble, size));
    for (const rect of boxes) assert.ok(rect.left >= 0 && rect.right <= width, JSON.stringify(rect));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.equal(overlaps(boxes[i]!, boxes[j]!), false);
    assert.equal(everyone(bubbles), count);
  });
}

test("trades in skipped intervals never attach to an earlier candle", () => {
  const sparse = [bar(0), bar(10)];
  const people = barPeople([trade(A, 0, "buy"), trade(B, 5, "sell"), trade(C, 10, "buy")], sparse, new Set(), undefined, "1m");
  assert.deepEqual(new Set(people.map(one => one.address)), new Set([A, C]));
});

test("a profile linked mid-candle cannot take credit for earlier trades", () => {
  const pilot = { callsign: "pilot", avatarUrl: null };
  const seen = rememberProfiles(new Map(), said({ [`${A}:${T0 + 5000}`]: pilot }));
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
  const known = rememberProfiles(new Map(), said({ [`${A}:${T0}`]: { callsign: "cat", avatarUrl: null } }));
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
  const seen = rememberProfiles(new Map(), said(named, before));
  assert.deepEqual(profileAt(seen, A, T0 + 200), cat, "nobody was named before the link");
  const forgotten = rememberProfiles(seen, said(named, before, withdrawn));
  assert.equal(profileAt(forgotten, A, T0 + 200), null);
  assert.equal(rememberProfiles(forgotten, said(named, before, withdrawn)), forgotten, "the older cached answer does not bring the name back");
  assert.deepEqual(profileAt(rememberProfiles(forgotten, said(withdrawn, named)), A, T0 + 200), cat, "a later answer names them again");
});

test("only an answer about the trade a name began with renews it, until the name is too old to stand", () => {
  const cat = { callsign: "cat", avatarUrl: null };
  const early = { [`${A}:${T0}`]: cat }, late = { [`${A}:${T0 + 500}`]: cat };
  const seen = rememberProfiles(new Map(), saidAt(READ, early));
  const entry = (map: typeof seen) => { const { sinceMs, readMs } = map.get(A.toLowerCase())!; return [sinceMs, readMs]; };
  // Between the two trades the wallet may have been unlinked and linked again.
  assert.equal(rememberProfiles(seen, saidAt(READ + 60_000, late)), seen);
  assert.deepEqual(entry(rememberProfiles(seen, saidAt(READ + 60_000, early))), [T0, READ + 60_000]);
  assert.deepEqual(entry(rememberProfiles(seen, saidAt(READ + 360_000, late))), [T0 + 500, READ + 360_000], "a name that ended leaves its place to the newer one");
  const hidden = rememberProfiles(seen, saidAt(READ + 60_000, { [`${A}:${T0}`]: { ...cat, sharesPortfolio: false } }));
  assert.equal(profileAt(hidden, A, T0)?.sharesPortfolio, false, "what the newest answer says of them counts");
});

test("names on screen are asked for again in one read, before they end", () => {
  const ask = (timestampMs: number) => ({ address: A, timestampMs });
  const held = [{ ask: ask(1), readMs: READ }, { ask: ask(2), readMs: READ + 100_000 }, { ask: ask(3), readMs: READ + 200_000 }];
  assert.deepEqual(dueAgain(held, READ + 279_999), []);
  assert.deepEqual(dueAgain(held, READ + 280_000), [ask(1), ask(2)], "the second would be due soon");
  assert.deepEqual(dueAgain(held, READ + 900_000).length, 3, "one that ended is still asked for");
  assert.equal(dueAgain(Array.from({ length: 60 }, (_, i) => ({ ask: ask(i), readMs: 0 })), READ).length, 20);
});

test("the faces that wear a name are asked by the question that gave it", () => {
  const seen = rememberProfiles(new Map(), said({ [`${A}:${T0}`]: { callsign: "cat", avatarUrl: null } }));
  const faces = barPeople([trade(A, 5, "buy"), trade(B, 5, "buy")], bars, new Set());
  assert.deepEqual(namedFaces([...faces, ...faces], seen), [{ ask: { address: A, timestampMs: T0 }, readMs: READ }]);
  assert.deepEqual(namedFaces(barPeople([trade(A, 5, "buy")], bars, new Set([A.toLowerCase()])), seen), [], "the viewer knows their own name");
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
  assert.deepEqual(currentRows(rows, []), [other], "of trades the chart no longer holds, only a wallet stays: no list says the name any more");
  assert.deepEqual(currentRows(rows, [...draw({ ...second, ...cat }), other]).map(({ sold }) => sold), [7, 1], "one of the name's trades went: its money goes too");
  const now = currentRows(rows, draw(first, second));
  assert.deepEqual(now.map(({ address, sold }) => [address, sold]).sort(), [[A, 5], [B, 7], [C, 1]], "each wallet with its own trades");
  assert.equal(currentRows(now, draw(second)), now, "still so once one of them is gone");
  const third = sale(A, "4", 2);
  const beside = currentRows([rows[0]!, draw(third)[0]!], draw(first, second, third));
  assert.deepEqual(beside.map(({ address, sold }) => [address, sold]).sort(), [[A, 7], [B, 7]], "a wallet already listed is not counted twice");
  // The launch's own history says it on the trade instead.
  const named = draw(first);
  const hidden = currentRows(named, draw({ ...first, anonymous: true }));
  assert.equal(bubbleProfile(hidden[0]!, new Map([[A, { profile: cat.profile, sinceMs: 0, readMs: READ }]]), null), null);
  assert.equal(currentRows(hidden, draw({ ...first, anonymous: true })), hidden);
  const follow = (followed: boolean) => barPeople([first], bars, new Set(), undefined, undefined, () => followed);
  const known = currentRows(named, follow(true));
  assert.deepEqual([known[0]!.followed, currentRows(known, follow(true)) === known, currentRows(known, follow(false))[0]!.followed], [true, true, false]);
});
