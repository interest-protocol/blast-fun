import assert from "node:assert/strict";
import test from "node:test";

import { unlockRows } from "./presale-rows.tsx";

const WEEK = 604_800_000;

test("when a buyer's tokens come is one row, and a cliff adds the day the first ones do", () => {
  const words = (rows: ReturnType<typeof unlockRows>) => rows.map(({ label, value }) => `${label}: ${String(value)}`);
  assert.deepEqual(words(unlockRows(null)), ["Tokens unlock: At launch"]);
  assert.deepEqual(words(unlockRows({ cliff_ms: "0", duration_ms: String(WEEK) })), ["Tokens unlock: Over 1 wk from claim"]);
  assert.deepEqual(words(unlockRows({ cliff_ms: String(WEEK / 7), duration_ms: String(WEEK) })), ["Tokens unlock: Over 1 wk from claim", "First tokens: After 1 d"]);
  assert.equal(unlockRows(undefined)[0]!.value, null, "terms that were not read promise nothing");
});
