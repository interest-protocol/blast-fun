import assert from "node:assert/strict";
import test from "node:test";
import { COIN_THESIS_REASONS, type CoinThesis, type CoinThesisLive } from "@blast/core/web/contracts/coin-theses.ts";
import { PRIVATE_STAMP, thesesPage, thesisRow, thesisStamp } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { holderFigures, notePrivate, pagesWithPrivate, positionOf, refusalCopy, stampAmount, stampFigures, stampLive, unserved, withPosted, withPrivate, type PrivateReads } from "./thesis-stamp.ts";

test("a stamp reads its share of supply and its value from atoms, exactly", () => {
  assert.deepEqual(stampFigures(positionOf(thesisStamp(12_400_000))), { share: "1.2%", value: "$4.3K", muted: false });
  assert.deepEqual(stampFigures(positionOf(thesisStamp(800_000))), { share: "0.08%", value: "$278", muted: false });
  assert.deepEqual(stampFigures(positionOf(thesisStamp(1_050))), { share: "<0.01%", value: "$0.36", muted: true });
  assert.equal(stampAmount({ atoms: thesisStamp(12_400_000).balance_atoms, decimals: 9 }), "12.4M");
  assert.equal(stampAmount({ atoms: "1", decimals: 9 }), "≈0");
});

test("a missing price or supply leaves its own column empty", () => {
  assert.deepEqual(stampFigures(positionOf(thesisStamp(12_400_000, { price_usd: null }))), { share: "1.2%", value: null, muted: false });
  assert.deepEqual(stampFigures(positionOf(thesisStamp(12_400_000, { supply_atoms: null }))), { share: null, value: "$4.3K", muted: false });
  assert.deepEqual(stampFigures(positionOf(thesisStamp(12_400_000, { supply_atoms: null, price_usd: null }))), { words: "12.4M held" });
});

test("dust under 0.01% of supply is named and muted; nothing held says so", () => {
  assert.deepEqual(stampFigures(positionOf(thesisStamp(99_999))), { share: "<0.01%", value: "$35", muted: true });
  assert.deepEqual(stampFigures(positionOf(thesisStamp(100_000))), { share: "0.01%", value: "$35", muted: false });
  assert.deepEqual(stampFigures(positionOf(thesisStamp(0))), { words: "No position" });
});

test("a private position has its own words, no figures and no live line", () => {
  const position = positionOf(PRIVATE_STAMP);
  assert.deepEqual(stampFigures(position), { words: "Position private" });
  assert.equal(stampLive(position, { state: "still_holds" }), null);
  assert.equal(stampLive(position, null), null, "not a past trader's \"Traded before\"");
  for (const other of [thesisStamp(0), thesisStamp(12_400_000, { price_usd: null }), thesisStamp(12_400_000, { price_usd: null, supply_atoms: null })]) {
    assert.notDeepEqual(stampFigures(positionOf(other)), stampFigures(position));
  }
});

test("every live line has its words and its one colour", () => {
  const line = (live: CoinThesisLive | null, tokens = 1_000) => stampLive(positionOf(thesisStamp(tokens)), live);
  assert.deepEqual(line({ state: "still_holds" }), { text: "Still holds", tone: "up" });
  assert.deepEqual(line({ state: "added", change_pct: 9_999 }), { text: "Added 9,999% since", tone: "up" });
  assert.deepEqual(line({ state: "back_in" }, 0), { text: "Back in", tone: "up" });
  assert.deepEqual(line({ state: "sold", change_pct: 40 }), { text: "Sold 40% since", tone: "down" });
  assert.deepEqual(line({ state: "exited" }), { text: "Exited", tone: "down" });
  assert.deepEqual(line({ state: "wallets_changed" }), { text: "Wallets changed" });
  assert.equal(line(null), null);
  assert.deepEqual(line(null, 0), { text: "Traded before" });
});

test("no position is called a past trader's only when the stamp says so", () => {
  assert.equal(stampLive(positionOf(thesisStamp(0, { eligibility: null })), null), null);
  assert.deepEqual(stampFigures(positionOf(thesisStamp(0, { eligibility: null }))), { words: "No position" });
  assert.deepEqual(stampLive(positionOf(thesisStamp(0, { eligibility: null })), { state: "back_in" }), { text: "Back in", tone: "up" });
});

const pageAt = (at: number | null, ...theses: CoinThesis[]) => ({ ...thesesPage(theses), as_of: at === null ? null : { checkpoint: 1, timestamp_ms: at, lag_ms: 0 } });

test("a thesis one read answers as private hides in another's older page, and shows in a newer one", () => {
  const shared = thesisRow(1, "mika");
  const other = thesisRow(2, "dizzy");
  const hidden = { ...shared, stamp: PRIVATE_STAMP, live: null };
  const known = notePrivate({}, "mika", pageAt(10, hidden, other));
  const shown = (at: number | null, reads = known) => pagesWithPrivate([pageAt(at, shared, other)], reads)[0]!.theses;
  assert.deepEqual(shown(9), [hidden, other]);
  assert.deepEqual(shown(10), [hidden, other], "the same time is not newer");
  assert.deepEqual(shown(11), [shared, other]);
  assert.deepEqual(shown(null), [hidden, other], "no telling which is newer");
  assert.deepEqual(shown(11, notePrivate({}, "mika", pageAt(null, hidden))), [hidden, other], "nor here");
  const same = [shared, other];
  assert.equal(withPrivate(same, 9, {}), same, "untouched without one");
});

test("a read's own newer answer replaces its earlier one, and an older one does not", () => {
  const shared = thesisRow(1, "mika");
  const hidden = { ...shared, stamp: PRIVATE_STAMP, live: null };
  const known = notePrivate({}, "mika", pageAt(10, hidden));
  const shown = (reads: PrivateReads, at: number | null) => withPrivate([shared], at, reads)[0]!.stamp.position;
  assert.equal(shown(notePrivate(known, "mika", pageAt(12, shared)), 5), "shared");
  assert.equal(shown(notePrivate(known, "mika", pageAt(8, shared)), 8), "private", "a page from before it");
  assert.equal(shown(notePrivate(known, "mika", pageAt(null, shared)), null), "shared", "no time, but the same read asked again");
  assert.equal(shown(notePrivate(known, "", pageAt(8, shared)), 8), "private", "another read does not answer for it");
});

test("a private answer with no time is dated by the read's next page, whether or not that lists the thesis", () => {
  const shared = thesisRow(1, "mika");
  const untimed = notePrivate({}, "", pageAt(null, { ...shared, stamp: PRIVATE_STAMP, live: null }));
  const shown = (reads: PrivateReads, at: number | null) => withPrivate([shared], at, reads)[0]!.stamp.position;
  const moved = notePrivate(untimed, "", pageAt(20, thesisRow(2, "mika")));
  assert.equal(shown(moved, 19), "private", "an older page brings nothing back");
  assert.equal(shown(moved, 20), "private");
  assert.equal(shown(moved, 21), "shared");
  assert.equal(shown(notePrivate(untimed, "", pageAt(null, thesisRow(2, "mika"))), 21), "private", "still no time to compare");
  assert.equal(shown(notePrivate(untimed, "mika", pageAt(20, thesisRow(2, "mika"))), 21), "private", "another read does not date it");
  assert.equal(shown(notePrivate(moved, "", pageAt(30, thesisRow(2, "mika"))), 21), "shared", "a time once known stands");
});

test("a thesis no read holds private is forgotten", () => {
  const shared = thesisRow(1, "mika");
  const hidden = { ...shared, stamp: PRIVATE_STAMP, live: null };
  const both = notePrivate(notePrivate({}, "mika", pageAt(10, hidden)), "", pageAt(11, hidden));
  const one = notePrivate(both, "mika", pageAt(12, shared));
  assert.deepEqual(one, { [shared.thesis_id]: { "": 11 } });
  assert.deepEqual(notePrivate(one, "", pageAt(12, shared)), {});
  assert.deepEqual(notePrivate({}, "", pageAt(12, shared)), {});
});

test("a post is let go once a page has it, or a later one of its author's", () => {
  const post = thesisRow(5, "mika", { hoursAgo: 2 });
  assert.deepEqual(unserved([post], [thesisRow(1, "mika", { hoursAgo: 9 }), thesisRow(2, "dizzy", { hoursAgo: 1 })]), [post]);
  assert.deepEqual(unserved([post], [post]), []);
  assert.deepEqual(unserved([post], [thesisRow(6, "mika", { hoursAgo: 1 })]), []);
});

test("every refusal names the coin and never a placeholder", () => {
  assert.equal(refusalCopy("not_found_trade", "MANIFEST"), "We couldn’t find a trade of $MANIFEST from your wallets");
  for (const reason of COIN_THESIS_REASONS) if (reason !== "holds" && reason !== "traded") assert.doesNotMatch(refusalCopy(reason, "MANIFEST"), /[{}']/);
});

test("a posted thesis takes its author's row until the page carries it", () => {
  const mika = thesisRow(1, "mika", { hoursAgo: 5, earlier_count: 2 });
  const other = thesisRow(2, "dizzy", { hoursAgo: 6 });
  const first = thesisRow(11, "mika", { hoursAgo: 2, earlier_count: undefined });
  const second = thesisRow(12, "mika", { hoursAgo: 1, earlier_count: undefined });
  const ids = (rows: readonly { thesis_id: string; earlier_count?: number }[]) => rows.map((row) => [Number(row.thesis_id.slice(-12)), row.earlier_count]);
  assert.deepEqual(ids(withPosted([mika, other], [first])), [[11, 3], [2, 0]]);
  assert.deepEqual(ids(withPosted([mika, other], [second, first])), [[12, 4], [2, 0]]);
  assert.deepEqual(ids(withPosted([other], [first])), [[11, 0], [2, 0]]);
  const served = [{ ...first, earlier_count: 3 }, other];
  assert.deepEqual(withPosted(served, [first]), served, "the page has it");
  assert.deepEqual(ids(withPosted(served, [second, first])), [[12, 4], [2, 0]]);
  const later = [thesisRow(13, "mika", { hoursAgo: 0 })];
  assert.deepEqual(withPosted(later, [first]), later, "a later thesis from another tab stays");
});

test("an author served on two pages keeps only their newest row", () => {
  const newest = thesisRow(3, "mika", { hoursAgo: 1 });
  const other = thesisRow(2, "dizzy", { hoursAgo: 6 });
  assert.deepEqual(withPosted([newest, other, thesisRow(1, "mika", { hoursAgo: 9 })], []), [newest, other]);
  const posted = thesisRow(9, "mika", { hoursAgo: 0 });
  assert.deepEqual(withPosted([newest, other, thesisRow(1, "mika", { hoursAgo: 9 })], [posted]).map((row) => row.thesis_id), [posted.thesis_id, other.thesis_id]);
});

test("a holder's position reads in the stamp's columns", () => {
  assert.deepEqual(holderFigures({ share_bps: 8, value_usd: "14.30", balance: "1" }), { share: "0.08%", value: "$14", muted: false });
  assert.deepEqual(holderFigures({ share_bps: 0, value_usd: "0.00", balance: "1" }), { share: "<0.01%", value: "<$0.01", muted: true });
  assert.deepEqual(holderFigures({ share_bps: null, value_usd: null, balance: "1" }), { share: null, value: null, muted: false });
});
