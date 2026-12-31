import assert from "node:assert/strict";
import { test } from "node:test";

import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";

import type { LiveTrade } from "../live-trades-model.ts";
import { homeFeed, landedOver, shownRun, type FeedEntry } from "./home-feed.ts";

const thesis = (id: string, at: number) => ({ thesis_id: id, created_at_ms: at }) as ThesisCard;
const trade = (at: number) => ({ id: `t${at}`, atMs: at }) as LiveTrade;
const trades = (...at: number[]) => at.map(trade);
/** "3 A 1": a thesis by its name, a run by how many trades it has. */
const read = (entries: readonly FeedEntry[]) => entries.map((entry) => entry.kind === "thesis" ? entry.card.thesis_id : entry.trades.length).join(" ");

test("New and Following stand by time, a trade over every thesis older than it", () => {
  const theses = [thesis("A", 50), thesis("B", 20)];
  for (const order of ["new", "following"] as const) {
    const feed = homeFeed({ grid: false, order, theses, more: false, trades: trades(90, 80, 70, 60, 30, 10) });
    assert.equal(read(feed), "4 A 1 B 1");
    assert.deepEqual(feed.flatMap((entry) => entry.kind === "trades" ? [entry.key] : []), ["A", "B", "end"]);
  }
});

test("trades past the last thesis wait while more theses are to come", () => {
  const theses = [thesis("A", 50)];
  assert.equal(read(homeFeed({ grid: false, order: "new", theses, more: true, trades: trades(60, 40, 30) })), "1 A");
  assert.equal(read(homeFeed({ grid: false, order: "top", theses, more: true, trades: trades(60, 40, 30, 20) })), "3 A");
});

test("Top keeps the rank and has the next three newest trades over each thesis", () => {
  const theses = [thesis("old", 1), thesis("new", 99), thesis("mid", 50)];
  assert.equal(read(homeFeed({ grid: false, order: "top", theses, more: false, trades: trades(9, 8, 7, 6) })), "3 old 1 new mid");
  assert.equal(read(homeFeed({ grid: false, order: "top", theses: theses.slice(0, 1), more: false, trades: trades(9, 8, 7, 6, 5) })), "3 old 2");
});

test("among a grid's cards a run waits until it fills one, and none is lost", () => {
  const theses = [thesis("A", 50), thesis("B", 45), thesis("C", 20)];
  assert.equal(read(homeFeed({ grid: true, order: "new", theses, more: false, trades: trades(60, 48, 30, 25, 10) })), "A B 4 C 1");
  assert.equal(read(homeFeed({ grid: true, order: "top", theses, more: false, trades: trades(9, 8, 7, 6) })), "3 A B C 1");
});

test("theses alone, trades alone, and nothing", () => {
  assert.equal(read(homeFeed({ grid: false, order: "new", theses: [thesis("A", 1)], more: false, trades: [] })), "A");
  assert.equal(read(homeFeed({ grid: false, order: "following", theses: [], more: false, trades: trades(2, 1) })), "2");
  assert.deepEqual(homeFeed({ grid: false, order: "top", theses: [], more: false, trades: [] }), []);
});

test("a run folds after three trades, and opens whole", () => {
  const run = { trades: trades(5, 4, 3, 2, 1) };
  assert.deepEqual([shownRun(run, false).rows.length, shownRun(run, false).folded], [3, 2]);
  assert.deepEqual([shownRun(run, true).rows.length, shownRun(run, true).folded], [5, 2]);
  assert.equal(shownRun({ trades: trades(3, 2, 1) }, false).folded, 0);
});

test("only what landed over the shown trades is new", () => {
  const shown = trades(5, 3);
  assert.equal(landedOver(shown, trades(7, 6, 5, 4, 3)), 2);
  assert.equal(landedOver(shown, trades(5, 4, 3, 2)), 0);
  assert.equal(landedOver([], trades(1)), 1);
  assert.equal(landedOver(shown, trades(9, 8)), 2);
});
