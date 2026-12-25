import assert from "node:assert/strict";
import test from "node:test";

import { ALON_NOW, ALON_READ } from "../../../../test/fixtures/social/commit/alon.ts";
import { commitTerms, type CommitInput } from "@blast/core/modules/social/commit/quote.ts";
import { commitSaleOf, commitViewerOf } from "./commit-view.ts";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { presaleFacts, unlockRows } from "./presale-rows.tsx";

const WEEK = 604_800_000;
const words = (rows: readonly FormFact[]) => rows.map(({ label, value }) => `${label}: ${String(value)}`);

test("when a buyer's tokens come is one row, and a cliff adds the day the first ones do", () => {
  assert.deepEqual(words(unlockRows(null)), ["Tokens unlock: At launch"]);
  assert.deepEqual(words(unlockRows({ cliff_ms: "0", duration_ms: String(WEEK) })), ["Tokens unlock: Over 1 wk from claim"]);
  assert.deepEqual(words(unlockRows({ cliff_ms: String(WEEK / 7), duration_ms: String(WEEK) })), ["Tokens unlock: Over 1 wk from claim", "First tokens: After 1 d"]);
  assert.equal(unlockRows(undefined)[0]!.value, null, "terms that were not read promise nothing");
});

test("a list sale's form says anyone can join from its second phase on, also once it has ended", () => {
  const from_ms = ALON_NOW + 1_000;
  const detail = { ...ALON_READ, presale: { ...ALON_READ.presale, allowlisted: true }, terms: { ...ALON_READ.terms!, public_buy: { from_ms, min_atoms: "1", hard_cap_from_ms: null } } };
  // Read while only the list could buy, as an open window keeps it.
  const sale = commitSaleOf(detail, { suiUsd: null }, ALON_NOW)!;
  const joins = (over: Partial<typeof ALON_READ.presale>, nowMs: number) => {
    const read = { ...detail, presale: { ...detail.presale, ...over } };
    const input: CommitInput = { sale, viewer: commitViewerOf({ sale, wallet: null, entry: null, allowlist: null }), typed: "", payWith: "SUI", blockers: [], why: "", whyError: null, nowMs };
    return words(presaleFacts({ detail: read, input, terms: commitTerms(sale, 0), held: false, wallet: null })).find((row) => row.startsWith("Who can join"));
  };
  assert.deepEqual([joins({}, from_ms - 1), joins({}, from_ms), joins({}, detail.presale.end_ms + 1)], ["Who can join: Allowlist only", "Who can join: Anyone", "Who can join: Anyone"]);
  assert.equal(joins({ allowlisted: false }, from_ms), undefined);
});
