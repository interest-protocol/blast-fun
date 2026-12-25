import assert from "node:assert/strict";
import test from "node:test";

import { ALON_NOW, ALON_READ } from "../../../../test/fixtures/social/commit/alon.ts";
import { commitTerms, type CommitInput } from "@blast/core/modules/social/commit/quote.ts";
import { commitSaleOf, commitViewerOf } from "./commit-view.ts";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { heldRows, presaleFacts, unlockRows } from "./presale-rows.tsx";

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

// The contract pays out only a sale that ends with its target; one atom short, everyone gets everything back.
test("what a buy comes to is a full refund until the raise, with the buy in it, has its target", () => {
  const target = BigInt(ALON_READ.presale.target_atoms);
  const outcome = (raised: bigint, quote: number, hard_cap_from_ms?: number) => {
    const detail = { ...ALON_READ, presale: { ...ALON_READ.presale, raised_atoms: String(raised) }, terms: { ...ALON_READ.terms!, hard_cap_from_ms } };
    const sale = commitSaleOf(detail, { suiUsd: null }, ALON_NOW)!;
    const input: CommitInput = { sale, viewer: commitViewerOf({ sale, wallet: null, entry: null, allowlist: null }), typed: String(quote), payWith: "SUI", blockers: [], why: "", whyError: null, nowMs: ALON_NOW };
    return words(presaleFacts({ detail, input, terms: commitTerms(sale, quote), held: false, wallet: null })).slice(0, 1);
  };
  const two = 2_000_000_000n;
  assert.deepEqual(outcome(0n, 2), ["If target missed: Full refund"]);
  assert.deepEqual(outcome(target - two - 1n, 2), ["If target missed: Full refund"], "one atom short with the buy in it");
  assert.deepEqual(outcome(target - two, 2), ["If it closed now: 100% filled"], "the buy itself brings the target");
  assert.deepEqual(outcome(target * 4n, 0), ["If it closed now: 25% filled, rest refunded"]);
  // A sale that stops at its target never takes the rest: it hands it back with the buy.
  assert.deepEqual(outcome(target - two / 2n, 2, ALON_NOW), ["Room left: 1 TSUI, rest back at once"]);
  assert.deepEqual(outcome(target - two, 2, ALON_NOW), ["If it closed now: 100% filled"]);
  assert.deepEqual(outcome(target - two - 1n, 2, ALON_NOW), ["If target missed: Full refund"]);
  assert.deepEqual(outcome(target - two / 2n, 2, ALON_NOW + 1), ["If it closed now: 99% filled, rest refunded"], "before its cap begins it takes everything");
});

test("a commitment gets its coins only with the target met, and once the sale has ended short of it, its money back", () => {
  const held = (raised: string, ended: boolean) => {
    const detail = { ...ALON_READ, presale: { ...ALON_READ.presale, raised_atoms: raised } };
    return heldRows({ detail, sale: commitSaleOf(detail, { suiUsd: null }, ALON_NOW)!, committed: 2, ended }).map(({ label, value }) => (typeof value === "string" ? `${label}: ${value}` : label));
  };
  const { target_atoms } = ALON_READ.presale;
  assert.deepEqual([held("0", false)[0], held(target_atoms, false)[0], held(target_atoms, true)[0]], ["If target met", "You get", "You get"]);
  assert.deepEqual(held("0", true), ["You get: Full refund"]);
});
