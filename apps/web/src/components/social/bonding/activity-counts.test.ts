import assert from "node:assert/strict";
import test from "node:test";
import { countText } from "./activity-counts.ts";

const page = (items: number, more = false) => ({ items, more });

test("a tab's number is what its list holds, and says when there are more", () => {
  assert.equal(countText([page(3)]), "3");
  assert.equal(countText([page(2_031)]), "2,031");
  assert.equal(countText([page(14_200)]), "14.2K");
  assert.equal(countText([page(20, true), page(4)]), "24+");
});

test("no number is shown for nothing, or while one part is not known", () => {
  assert.equal(countText([page(0), page(0)]), undefined);
  assert.equal(countText([page(5), null]), undefined);
});
