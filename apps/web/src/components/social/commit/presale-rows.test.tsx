import assert from "node:assert/strict";
import test from "node:test";

import { ALON_NOW, ALON_READ } from "../../../../test/fixtures/social/commit/alon.ts";
import { commitTerms, type CommitInput } from "@blast/core/modules/social/commit/quote.ts";
import { commitSaleOf, commitViewerOf } from "./commit-view.ts";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { heldRows, presaleDetails, presaleFacts, unlockRows } from "./presale-rows.tsx";

const WEEK = 604_800_000;
const words = (rows: readonly FormFact[]) => rows.map(({ label, value }) => `${label}: ${String(value)}`);

test("when a buyer's tokens come is one row, and a cliff adds the day the first ones do", () => {
  assert.deepEqual(words(unlockRows(null)), ["Tokens unlock: At launch"]);
  assert.deepEqual(words(unlockRows({ cliff_ms: "0", duration_ms: String(WEEK) })), ["Tokens unlock: Over 1 wk from claim"]);
  assert.deepEqual(words(unlockRows({ cliff_ms: String(WEEK / 7), duration_ms: String(WEEK) })), ["Tokens unlock: Over 1 wk from claim", "First tokens: After 1 d"]);
  assert.equal(unlockRows(undefined)[0]!.value, null, "terms that were not read promise nothing");
});

test("a list sale's form opens to everyone in place: its rows change their words and stay as many, also once it has ended", () => {
  const from_ms = ALON_NOW + 60_000;
  const detail = { ...ALON_READ, presale: { ...ALON_READ.presale, allowlisted: true }, terms: { ...ALON_READ.terms!, public_buy: { from_ms, min_atoms: "1", hard_cap_from_ms: null } } };
  // Read while only the list could buy, as an open window keeps it.
  const sale = commitSaleOf(detail, { suiUsd: null }, ALON_NOW)!;
  const access = (nowMs: number, on: boolean | null, wallet: string | null = `0x${"ab".repeat(32)}`, read = detail) => {
    const input: CommitInput = { sale, viewer: commitViewerOf({ sale, wallet: null, entry: null, allowlist: on === null ? null : { on, cap: null } }), typed: "", payWith: "SUI", blockers: [], why: "", whyError: null, nowMs };
    const rows = words(presaleFacts({ detail: read, input, terms: commitTerms(sale, 0), held: false, wallet }));
    return rows.slice(0, rows.findIndex((row) => row.startsWith("If ")));
  };
  const opened = ["Who can join: Anyone", "Your wallet: 0xabab…abab", "Open to everyone: Now"];
  assert.deepEqual(access(ALON_NOW, false), ["Who can join: Allowlist only", "Wallet checked: 0xabab…abab", "Open to everyone: In 1m 0s"]);
  assert.deepEqual(access(ALON_NOW, true)[0], "Who can join: Allowlist, you’re on it");
  // The form drops its place on the list at that moment, whatever it was.
  for (const nowMs of [from_ms, detail.presale.end_ms + 1]) assert.deepEqual(access(nowMs, null), opened);
  assert.equal(access(ALON_NOW, null).length, opened.length, "the list was still being read");
  assert.equal(access(ALON_NOW, null, null).length, access(from_ms, null, null).length, "signed out");
  assert.deepEqual(access(from_ms, null, null, { ...detail, presale: { ...detail.presale, allowlisted: false } }), []);
});

test("the limits under Details stay as many when a sale opens to everyone, and a sale that never does names only its own", () => {
  const from_ms = ALON_NOW + 60_000;
  const limits = (nowMs: number, allowlisted: boolean, opens: boolean) => {
    const detail = { ...ALON_READ, presale: { ...ALON_READ.presale, allowlisted, min_commitment_atoms: "1000000000", wallet_cap_atoms: "5000000000" }, terms: { ...ALON_READ.terms!, ...(opens ? { public_buy: { from_ms, min_atoms: "2000000000", hard_cap_from_ms: null } } : {}) } };
    const sale = commitSaleOf(detail, { suiUsd: null }, nowMs)!;
    const allowlist = allowlisted && nowMs < from_ms ? { on: true, cap: 25 } : null;
    const input: CommitInput = { sale, viewer: commitViewerOf({ sale, wallet: null, entry: null, allowlist }), typed: "", payWith: sale.quoteCoin!, blockers: [], why: "", whyError: null, nowMs };
    return words(presaleDetails({ detail, input })).filter((row) => /^(Minimum|Wallet limit): /.test(row));
  };
  const opened = ["Minimum: 2 TSUI", "Wallet limit: None"];
  assert.deepEqual([limits(from_ms - 1, true, true), limits(from_ms, true, true)], [["Minimum: None", "Wallet limit: 25 TSUI"], opened]);
  assert.deepEqual([limits(from_ms - 1, false, true), limits(from_ms, false, true)], [["Minimum: 1 TSUI", "Wallet limit: 5 TSUI"], opened]);
  assert.deepEqual([limits(ALON_NOW, true, false), limits(ALON_NOW, false, false)], [["Wallet limit: 25 TSUI"], ["Minimum: 1 TSUI", "Wallet limit: 5 TSUI"]]);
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
  assert.deepEqual(outcome((target * 4255n) / 1000n, 0), ["If it closed now: 23% filled, rest refunded"], "cut, as the page says it");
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
