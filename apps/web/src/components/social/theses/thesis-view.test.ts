import assert from "node:assert/strict";
import test from "node:test";

import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { THESES_NOW, thesisCard } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { emptyWords, holdOf, postedThesisView, resultOf, stillIn, withOwn, type HeldThesis } from "./thesis-view.ts";

const HOUR = 3_600_000;

// Fails if an author who shares nothing counts as one who sold, or a filter that leaves nobody reads as nobody posted.
test("Still holding says what was found among the theses checked, under Following too", () => {
  assert.equal(emptyWords("top", "HALO", true, 150), "No shared holdings found among the 150 theses checked");
  assert.equal(emptyWords("following", "HALO", true, 1), "No shared holdings found among the 1 thesis checked");
  assert.equal(emptyWords("following", "HALO", true, 0), "No theses on $HALO from people you follow");
  assert.equal(emptyWords("following", "HALO", false, 3), "No theses on $HALO from people you follow");
  assert.equal(emptyWords("top", "HALO", false, 150), "No theses in the last 30 days");
});

test("the result is the live price against the price at the post, a loss as plain as a win", () => {
  assert.deepEqual(resultOf("0.000084", "0.000286"), { text: "3.4×", tone: "up" });
  assert.deepEqual(resultOf("1", "1.184"), { text: "+18.4%", tone: "up" });
  assert.deepEqual(resultOf("1", "0.379"), { text: "−62.1%", tone: "down" });
  assert.equal(resultOf("1", "1")?.tone, null);
  assert.deepEqual([resultOf("1", "1.2")?.text, resultOf("1", "1.00004")?.text, resultOf("1", "0.00004")?.text], ["+20.0%", "+<0.1%", "−99.9%"], "never flat, never all gone");
  assert.equal(resultOf("0.0001", "0.1234")?.text, "1,234×");
  assert.deepEqual([resultOf(null, "1"), resultOf("1", null), resultOf("0", "1")], [null, null, null]);
});

test("each position has its own words: sold only for a sale, moved only for a send, else no longer holds", () => {
  const words = (position: ThesisCard["position"]) => holdOf(thesisCard(1, "mika", { hoursAgo: 9, posted: { price_usd: "0.001", market_cap_usd: null }, position }));
  assert.deepEqual(words({ state: "holds" }), { text: "still holds", tone: "up" });
  assert.deepEqual(words({ state: "added", pct: 38 }), { text: "added 38%", tone: "up" });
  assert.deepEqual(words({ state: "sold_part", pct: 80 }), { text: "sold 80%", tone: "sold" });
  assert.deepEqual(words({ state: "sold", sold_at_ms: THESES_NOW - 7 * HOUR, sold_price_usd: "0.0018" }), { text: "sold at +80.0%, 2h later", tone: "sold" });
  assert.deepEqual(words({ state: "sold", sold_at_ms: THESES_NOW - 9 * HOUR, sold_price_usd: null }), { text: "sold right after", tone: "sold" });
  assert.deepEqual(words({ state: "sold", sold_at_ms: null }), { text: "sold", tone: "sold" });
  assert.deepEqual(words({ state: "moved" }), { text: "moved the coins" });
  assert.deepEqual(words({ state: "left" }), { text: "no longer holds" });
  assert.equal(words(null), null, "a private position says nothing");
});

test("a card follows the live figures, and both ends of it are in one measure", () => {
  const card = thesisCard(1, "mika", { hoursAgo: 72 });
  const shown = (live?: Parameters<typeof postedThesisView>[1], from = card) => {
    const { ago, from: posted, to, result } = postedThesisView(from, live, THESES_NOW);
    return [ago, posted, to, result?.text];
  };
  assert.deepEqual(shown(), ["3d", "$84K", "$286K", "3.4×"], "the figures it was read with");
  assert.deepEqual(shown({ priceUsd: null, marketCapUsd: null }), ["3d", "$84K", null, undefined], "live figures taken back never leave the old ones standing");
  assert.deepEqual(shown({ priceUsd: "0.000042", marketCapUsd: "42000" }), ["3d", "$84K", "$42K", "−50.0%"]);
  assert.deepEqual(shown({ priceUsd: "0.5", marketCapUsd: null }, { ...card, posted: { price_usd: "0.25", market_cap_usd: "84000" } }), ["3d", "$0.2500", "$0.5000", "2.0×"], "prices when a cap is unknown");
  assert.deepEqual(shown({ priceUsd: "0.000084", marketCapUsd: "66000" }), ["3d", "$66K", "$66K", "0.0%"], "coins that left the supply since the post are no move");
});

test("what they have now is worth its live price, sold is Closed, and a private or moved one says nothing", () => {
  const bag = ({ holding, ...card }: Partial<HeldThesis>, live?: Parameters<typeof postedThesisView>[1]) => postedThesisView({ ...thesisCard(1, "mika", card), holding }, live, THESES_NOW).bag;
  const holding = { balance_atoms: "144000000000000000", profit_usd: "812.50", profit_bps: 7_800 };
  assert.deepEqual(bag({ holding }), { value: "$41.2K", profit: { usd: "+$812.50", share: "+78%", tone: "up" } });
  assert.deepEqual(bag({ holding }, { priceUsd: "0.0001", marketCapUsd: null })?.value, "$14.4K", "the live price");
  assert.equal(bag({ holding }, { priceUsd: null, marketCapUsd: null }), null, "no price is no value, never an old one");
  assert.deepEqual(bag({ position: { state: "sold", sold_at_ms: null }, holding: { balance_atoms: "0", profit_usd: "-31.40", profit_bps: -1_240 } }), { value: null, profit: { usd: "−$31.40", share: "−12%", tone: "down" } });
  assert.deepEqual(bag({ holding: { ...holding, profit_bps: null } })?.profit, { usd: "+$812.50", share: null, tone: "up" }, "what it cost is not known: the dollars alone");
  assert.deepEqual(bag({ holding: { ...holding, profit_usd: null, profit_bps: null } }), { value: "$41.2K", profit: null });
  assert.deepEqual([bag({ position: null, holding }), bag({ position: { state: "moved" }, holding }), bag({})], [null, null, null]);
  const crumb = { position: { state: "sold", sold_at_ms: null } as const, holding: { ...holding, balance_atoms: "1000000000" } };
  assert.equal(bag(crumb)?.value, null, "a sale that left a thousandth behind is Closed");
  assert.equal(stillIn({ ...thesisCard(1, "mika"), ...crumb }), false);
});

test("the viewer's own post stands on top until a list can have it, and one they deleted never comes back", () => {
  const [mine, older] = [thesisCard(9, "jose", { hoursAgo: 1 }), thesisCard(2, "dizzy", { hoursAgo: 6 })];
  const posted = { card: mine, atMs: THESES_NOW };
  const ids = (page: readonly ThesisCard[], deleted: readonly ThesisCard[] = [], readAtMs = THESES_NOW + 5_000) =>
    withOwn(page, { posted, deleted: new Set(deleted.map((card) => card.thesis_id)) }, readAtMs).map(({ thesis_id }) => Number(thesis_id.slice(-12)));
  assert.deepEqual(ids([older]), [9, 2]);
  assert.deepEqual(ids([mine, older]), [9, 2]);
  assert.deepEqual(ids([older], [], THESES_NOW + 60_000), [2], "gone from a list read a minute later: deleted or taken down");
  assert.deepEqual(ids([mine, older], [mine]), [2], "a list read just after the deletion can still have it");
});
