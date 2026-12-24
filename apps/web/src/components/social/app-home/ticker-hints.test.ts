import assert from "node:assert/strict";
import test from "node:test";

import type { HomeLaneCoin, HomeLaneStat, HomeLaneView } from "@blast/core/modules/social/contracts/home-lanes.ts";

import { opensMarket } from "#web/components/blast-ui/opening-coin.ts";

import { homeTickerCoin } from "./ticker-coin.ts";
import { EMPTY_HINTS, HINT_RULES, offerHints, takeHint, tickerHintWatch, type TickerHint } from "./ticker-hints.ts";

const NOW = 1_800_000_000_000;
const TYPE = `0x${"1".padStart(64, "0")}::c::C`;

function coin(s: Partial<HomeLaneStat>, over: Partial<HomeLaneCoin> = {}): HomeLaneCoin {
  return {
    i: 0, coin: TYPE, sym: "QSUI", name: "Quantum Sui", dec: 9, x: "live", venue: "blast_curve", tr: true, born: NOW - 3_600_000,
    pool: `blast_curve:0x${"2".padStart(64, "0")}`, q: 0, cl: "live",
    s: { k: 1, t: NOW, l: "live", m: "4000.00", c: 0, h: 10, p: 4_000, w: { "5m": ["0.00", 0] }, n: { "5m": [0, 0] }, nt: NOW, ...s },
    ...over,
  } as HomeLaneCoin;
}

const view = (...coins: HomeLaneCoin[]): HomeLaneView =>
  ({ coins: new Map(coins.map((each, i) => [i, each])), order: { "5m": [], "1h": [], "6h": [], "24h": coins.map((_, i) => i) }, seq: 0 });

test("a coin's marks fire once, on live fresh deltas only, never from the baseline", () => {
  const watch = tickerHintWatch();
  const start = view(coin({ p: 5_200, m: "12000.00" }));
  assert.deepEqual(watch("graduating", undefined, start, NOW - 1_000, NOW), [], "a snapshot only records where the coin stands");
  const crossed = view(coin({ p: 9_050, m: "26000.00", n: { "5m": [11, 2] }, nt: NOW, w: { "5m": ["1200.00", 0] } }));
  const hints = watch("graduating", start, crossed, NOW - 1_000, NOW);
  assert.deepEqual(hints.map((hint) => [hint.kind, hint.tier]), [["bonding", 9_000], ["cap", 25_000], ["rush", 10], ["volume", 1_000]]);
  assert.equal(hints[0]!.coin.href.length > 0, true);
  assert.deepEqual(watch("graduating", crossed, crossed, NOW - 1_000, NOW), [], "the same marks never repeat");
  const stale = view(coin({ t: NOW - 60_000, p: 10_000, l: "migration_ready" }));
  assert.deepEqual(watch("graduating", crossed, stale, NOW - 1_000, NOW), [], "an old observation is a catch-up, not news");
  const hidden = view(coin({ p: 10_000, l: "migration_ready" }));
  assert.deepEqual(watch("graduating", crossed, hidden, null, NOW), [], "a frame while hidden only moves the baseline");
});

test("an event opens a graduated sale's coin at once, and never a raise", () => {
  const event = (lifecycle: string) => {
    const watch = tickerHintWatch();
    const sale = { sale: `0x${"3".repeat(64)}`, x: lifecycle, venue: "bluefin", cl: null, pool: null };
    const before = view(coin({ l: null, p: null, m: "12000.00" }, sale));
    watch("graduated", undefined, before, NOW - 1_000, NOW);
    const [hint] = watch("graduated", before, view(coin({ k: 2, l: null, p: null, m: "120000.00" }, sale)), NOW - 1_000, NOW);
    assert.match(hint!.coin.href, /^\/presale\//);
    return opensMarket(hint!.coin.href, hint!.coin);
  };
  assert.equal(event("migrated"), true);
  assert.equal(event("raising"), false);
});

test("bonding fires once, and a cooled five-minute window can fire again", () => {
  const watch = tickerHintWatch();
  const quiet = view(coin({ p: 9_500 }));
  watch("graduating", undefined, quiet, NOW - 1_000, NOW);
  const bonded = view(coin({ k: 2, p: 10_000, l: "migration_ready", n: { "5m": [6, 0] }, nt: NOW }));
  const first = watch("graduating", quiet, bonded, NOW - 1_000, NOW);
  assert.deepEqual(first.map((hint) => hint.kind), ["bonded", "rush"]);
  const cooled = view(coin({ k: 3, p: 10_000, l: "migration_ready", n: { "5m": [1, 0] }, nt: NOW + 1 }, {}));
  assert.deepEqual(watch("graduating", bonded, cooled, NOW - 1_000, NOW + 1), []);
  const again = view(coin({ k: 4, p: 10_000, l: "migration_ready", n: { "5m": [7, 0] }, nt: NOW + 2 }));
  const second = watch("graduating", cooled, again, NOW - 1_000, NOW + 2);
  assert.deepEqual(second.map((hint) => hint.kind), ["rush"]);
  assert.notEqual(second[0]!.id, first[1]!.id, "each crossing is its own event, so the queue does not drop the second");
});

test("completion is news only when the coin was known not to have completed", () => {
  const watch = tickerHintWatch();
  const unknown = view(coin({ l: null, p: null }, { cl: null }));
  watch("graduated", undefined, unknown, NOW - 1_000, NOW);
  const done = view(coin({ k: 2, l: "migration_ready", p: null }, { cl: null }));
  assert.deepEqual(watch("graduated", unknown, done, NOW - 1_000, NOW), [], "a stage the read did not carry was not a completion");
});

test("an older copy of a coin's figures, from another lane, does not re-arm a mark", () => {
  const watch = tickerHintWatch();
  const quiet = view(coin({ k: 5, n: { "5m": [2, 0] } }));
  watch("graduating", undefined, quiet, NOW - 1_000, NOW);
  const rush = view(coin({ k: 6, n: { "5m": [6, 0] } }));
  assert.deepEqual(watch("graduating", quiet, rush, NOW - 1_000, NOW).map((hint) => hint.kind), ["rush"]);
  const older = view(coin({ k: 5, n: { "5m": [2, 0] } }));
  assert.deepEqual(watch("new", undefined, older, NOW - 1_000, NOW), []);
  assert.deepEqual(watch("graduating", rush, rush, NOW - 1_000, NOW), [], "the newer figure is still the same rush");
});

test("a figure the feed only now reports is a catch-up, not a crossing", () => {
  const watch = tickerHintWatch();
  const read = view(coin({ k: 0, w: {}, n: undefined, nt: undefined }));
  watch("graduated", undefined, read, NOW - 1_000, NOW);
  const counted = view(coin({ n: { "5m": [50, 3] }, nt: NOW, w: { "5m": ["900.00", 0] } }));
  assert.deepEqual(watch("graduated", read, counted, NOW - 1_000, NOW), [], "the first count and volume only set where the coin stands");
  const more = view(coin({ n: { "5m": [60, 3] }, nt: NOW, w: { "5m": ["1100.00", 0] } }));
  assert.deepEqual(watch("graduated", counted, more, NOW - 1_000, NOW).map((hint) => [hint.kind, hint.tier]), [["volume", 1_000]]);
});

test("a new launch with a big first buy is a launch; a small one is not", () => {
  const watch = tickerHintWatch();
  const lane = view();
  watch("new", undefined, lane, NOW - 1_000, NOW);
  const big = coin({ p: 900, m: "1800.00", w: { "5m": ["240.00", 0] } }, { born: NOW - 5_000 });
  assert.deepEqual(watch("new", lane, view(big), NOW - 1_000, NOW).map((hint) => [hint.kind, hint.tier]), [["launch", 240]]);
  const otherWatch = tickerHintWatch();
  otherWatch("new", undefined, lane, NOW - 1_000, NOW);
  const small = coin({ w: { "5m": ["20.00", 0] } }, { born: NOW - 5_000 });
  assert.deepEqual(otherWatch("new", lane, view(small), NOW - 1_000, NOW), []);
  const grew = coin({ w: { "5m": ["150.00", 0] } }, { born: NOW - 5_000 });
  assert.deepEqual(otherWatch("new", view(small), view(grew), NOW - 1_000, NOW).map((hint) => hint.kind), ["launch"], "a launch that fills up within its window still counts");
});

function hint(key: string, kind: TickerHint["kind"], atMs = NOW, tier = 1): TickerHint {
  return { id: `${key}:${kind}${tier === 1 ? "" : `:${tier}`}`, key, kind, tier, atMs, coin: { coinType: key, symbol: key, name: key, logo: null, href: "/" } };
}

test("the queue spaces hints, keeps each coin's strongest, drops repeats and stale ones", () => {
  let state = offerHints(EMPTY_HINTS, [hint("a", "volume"), hint("a", "bonding"), hint("b", "rush")], NOW);
  assert.deepEqual(state.queue.map((each) => each.id), ["a:bonding", "b:rush"]);
  let next = takeHint(state, NOW);
  assert.equal(next.hint?.id, "a:bonding");
  state = next.state;
  next = takeHint(state, NOW + 1_000);
  assert.equal(next.hint, null, "the next waits for the gap");
  assert.equal(next.wait, HINT_RULES.gapMs - 1_000);
  state = offerHints(next.state, [hint("a", "volume"), hint("b", "rush")], NOW + 2_000);
  assert.deepEqual(state.queue.map((each) => each.id), ["b:rush"], "a shown coin waits its minute; a seen id never repeats");
  next = takeHint(state, NOW + HINT_RULES.gapMs);
  assert.equal(next.hint?.id, "b:rush");
  const late = offerHints(EMPTY_HINTS, [hint("c", "cap", NOW)], NOW);
  assert.equal(takeHint(late, NOW + HINT_RULES.staleMs + 1).hint, null, "a hint that waited too long is stale");
  const waiting = offerHints(EMPTY_HINTS, [hint("d", "bonding", NOW, 5_000)], NOW);
  assert.deepEqual(offerHints(waiting, [hint("d", "bonding", NOW + 1, 9_000)], NOW + 1).queue.map((each) => each.tier), [9_000], "a higher mark replaces the waiting one");
});

// This fails if the buy count's freshness follows the price time: a count-only frame would then never
// announce, and a launch first seen with figures from before this subscription would replay on reconnect.
test("a rush follows its count's time, and a launch needs figures observed during this subscription", () => {
  const watch = tickerHintWatch();
  const quiet = view(coin({ k: 5, t: NOW - 60_000, n: { "5m": [2, 0] }, nt: NOW - 1_000 }));
  watch("graduating", undefined, quiet, NOW - 2_000, NOW);
  const counted = view(coin({ k: 6, t: NOW - 60_000, n: { "5m": [6, 0] }, nt: NOW }));
  assert.deepEqual(watch("graduating", quiet, counted, NOW - 2_000, NOW).map((each) => each.kind), ["rush"]);
  const before = tickerHintWatch();
  before("new", undefined, view(), NOW - 1_000, NOW);
  const old = coin({ t: NOW - 5_000, w: { "5m": ["240.00", 0] } }, { born: NOW - 10_000 });
  assert.deepEqual(before("new", view(), view(old), NOW - 1_000, NOW), [], "observed before this subscription began");
});

test("a coin Home does not list for its name takes no ticker", () => {
  const named = (name: string) => homeTickerCoin({ coinType: `0x${"4".padStart(64, "0")}::c::C`, name, symbol: "C" });
  assert.deepEqual([named("Mysten Fags"), named("Mysten Cats")], [false, true]);
});

test("an expired hint does not outrank a fresh one for its coin", () => {
  const waiting = offerHints(EMPTY_HINTS, [hint("e", "bonding", NOW)], NOW);
  const later = NOW + HINT_RULES.staleMs + 1;
  assert.deepEqual(offerHints(waiting, [hint("e", "volume", later)], later).queue.map((each) => each.id), ["e:volume"]);
});

test("a coin with no place in the lane is no news, so a paid one is never announced unmarked", () => {
  const unplaced = (...coins: HomeLaneCoin[]) => ({ ...view(...coins), order: view().order });
  const watch = tickerHintWatch();
  const quiet = unplaced(coin({}));
  watch("new", undefined, quiet, NOW - 1_000, NOW);
  const launch = coin({ w: { "5m": ["240.00", 0] } }, { i: 1, coin: `0x${"4".padStart(64, "0")}::c::C`, born: NOW - 5_000 });
  const moved = [coin({ k: 2, m: "26000.00" }), launch] as const;
  assert.deepEqual(watch("new", quiet, unplaced(...moved), NOW - 1_000, NOW), []);
  assert.deepEqual(watch("new", unplaced(...moved), view(...moved), NOW - 1_000, NOW).map((hint) => hint.kind), ["launch"], "a launch is news once it earns its place");
});
