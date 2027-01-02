import assert from "node:assert/strict";
import test from "node:test";

import { blastColumns, columnsText, moveColumn, savedTable, shownColumns, switchColumn, TABLE_COLUMNS } from "./table-columns.ts";

const START = blastColumns(new Set(["trend", "mc", "vol", "net"]));

test("a column keeps its place while it is off, and moves with the rest", () => {
  assert.deepEqual(shownColumns(START), ["trend", "mc", "vol", "net"]);
  const liquid = switchColumn(START, "liq", true);
  assert.deepEqual(shownColumns(liquid), ["trend", "mc", "vol", "liq", "net"]);
  assert.deepEqual(shownColumns(moveColumn(liquid, "net", 0)), ["net", "trend", "mc", "vol", "liq"]);
  assert.deepEqual(shownColumns(moveColumn(liquid, "trend", TABLE_COLUMNS.length - 1)), ["mc", "vol", "liq", "net", "trend"]);
});

test("the reader's columns come back as they were kept, and anything else is Blast's", () => {
  const own = moveColumn(START, "net", 1);
  assert.deepEqual(savedTable(columnsText(own)), own);
  for (const text of [undefined, 3, "", "trend mc", columnsText(own).replace("mc", "zz"), columnsText(own).replace("mc", "vol"), columnsText(blastColumns(new Set()))]) {
    assert.equal(savedTable(text), null, String(text));
  }
});
