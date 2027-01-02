import assert from "node:assert/strict";
import test from "node:test";

import { addColumn, hideParts, MOST_COLUMNS, NO_PARTS, partsText, pickColumn, placeColumn, removeColumn, savedColumns, savedParts, startParts } from "./launch-columns.ts";

const BLAST = ["new", "graduating", "graduated"] as const;

test("a picked list takes the column, and one already on the board trades places with it", () => {
  assert.deepEqual(pickColumn(BLAST, 1, "movers"), ["new", "movers", "graduated"]);
  assert.deepEqual(pickColumn(BLAST, 0, "graduated"), ["graduated", "graduating", "new"]);
  assert.deepEqual(pickColumn(BLAST, 2, "graduated"), BLAST);
});

test("picking the way back to Blast's order leaves nothing saved", () => {
  const moved = pickColumn(BLAST, 0, "positions");
  assert.deepEqual(savedColumns(moved), ["positions", "graduating", "graduated"]);
  assert.equal(savedColumns(pickColumn(moved, 0, "new")), null);
});

test("the board holds one to six columns, none twice", () => {
  const six = (["movers", "live", "positions"] as const).reduce(addColumn, BLAST as readonly Parameters<typeof addColumn>[1][]);
  assert.equal(six.length, MOST_COLUMNS);
  assert.deepEqual(savedColumns(six), six);
  assert.equal(addColumn(six, "holders"), six, "a seventh is not taken");
  assert.equal(addColumn(BLAST, "new"), BLAST);
  assert.deepEqual(removeColumn(BLAST, "new"), ["graduating", "graduated"]);
  assert.deepEqual(removeColumn(["live"], "live"), ["live"], "the last one stays");
  assert.deepEqual(savedColumns(["live"]), ["live"]);
  for (const bad of [[], "new", ["watchlist"]]) assert.equal(savedColumns(bad), null, String(bad));
});

test("a column is put where it is dropped, and a list that was off comes in only among the ones that are on", () => {
  assert.deepEqual(placeColumn(BLAST, "graduated", 0), ["graduated", "new", "graduating"]);
  assert.deepEqual(placeColumn(BLAST, "new", 7), ["graduating", "graduated", "new"], "dropped among the ones that are off, it is the last");
  assert.deepEqual(placeColumn(BLAST, "live", 1), ["new", "live", "graduating", "graduated"]);
  assert.equal(placeColumn(BLAST, "live", 3), BLAST);
  const six = ["new", "graduating", "graduated", "movers", "holders", "live"] as const;
  assert.equal(placeColumn(six, "positions", 0), six, "no seventh");
});

test("a saved list this version does not know costs only its own place", () => {
  assert.deepEqual(savedColumns(["live", "watchlist", "new", "live", "movers"]), ["live", "new", "movers"]);
  assert.deepEqual(savedColumns(["movers", "live", "positions", "new", "graduating", "graduated", "holders"])?.length, MOST_COLUMNS);
  assert.equal(savedColumns(["new", "watchlist", "graduating", "graduated"]), null, "what stays is Blast's own order");
});

test("what a column leaves out is its own until it is used for all, and comes back from a cookie or the browser's history", () => {
  const one = hideParts({}, ["new"], ["buy", "graph"]);
  assert.deepEqual(one, { new: ["graph", "buy"] });
  const all = hideParts(one, ["new", "movers", "live"], ["cap"]);
  assert.deepEqual(all, { new: ["cap"], movers: ["cap"] }, "Live lists trades, which have no such parts");
  assert.deepEqual(hideParts(all, ["new"], NO_PARTS), { movers: ["cap"] });
  assert.deepEqual(savedParts(partsText(one)), one);
  assert.deepEqual(savedParts(one), one);
  for (const bad of [undefined, null, "05", { new: "9" }, { live: "0" }, { new: 5 }, { watchlist: "0" }]) assert.equal(savedParts(bad), null, JSON.stringify(bad));
});

test("Focus starts with less, and a list set to show everything stays that way", () => {
  const start = startParts(true);
  assert.deepEqual(start, ["graph", "links"]);
  assert.deepEqual(startParts(false), NO_PARTS);
  const own = hideParts({}, ["new", "trending"], NO_PARTS, start);
  assert.deepEqual(own, { new: [], trending: [] }, "nothing left out is a choice here");
  assert.deepEqual(savedParts(partsText(own), start), own);
  assert.deepEqual(savedParts(own, start), own);
  assert.deepEqual(hideParts(own, ["new"], ["links", "graph"], start), { trending: [] }, "back at the start it is no choice");
  assert.equal(savedParts({ new: "04" }, start), null);
  for (const odd of ["x", "9", "0x", "00", "40", "0 4", ["graph", "graph"], ["nothing"], ["links", "graph"]]) {
    assert.equal(savedParts({ new: odd }, start), null, `${JSON.stringify(odd)} is not a choice to show everything`);
  }
});
