import assert from "node:assert/strict";
import test from "node:test";

import { z } from "@blast/core/lib/zod.ts";
import { socialPnlSchema } from "@blast/core/web/contracts/pnl.ts";
import { routedHistorySchema } from "@blast/core/web/contracts/routed-trades.ts";

import { exactSocialResponse, parseSocialResponse } from "./social-api.ts";

/**
 * Every backend answer the web app reads passes through
 * `parseSocialResponse`, so a field the server adds must not break the tab
 * that is open when it ships (Jose, 2026-12-04: additive features ship fast).
 * What is still refused is what is actually wrong: a missing required field,
 * a wrong type, a refused value.
 */
test("an answer carrying a field this bundle never heard of is read, and the field left out", () => {
  const contract = z.strictObject({ kept: z.string(), count: z.number() });
  const read = parseSocialResponse(contract, { kept: "yes", count: 2, added_later: { deep: true } });
  assert.deepEqual(read?.data, { kept: "yes", count: 2 });
});

test("a missing field, a wrong type and a refused value still fail", () => {
  const contract = z.strictObject({ kept: z.string(), count: z.number().min(1) });
  assert.equal(parseSocialResponse(contract, { count: 2 }), null);
  assert.equal(parseSocialResponse(contract, { kept: "yes", count: "2" }), null);
  assert.equal(parseSocialResponse(contract, { kept: "yes", count: 0 }), null);
  assert.equal(parseSocialResponse(contract, [{ kept: "yes", count: 2 }]), null);
  assert.equal(parseSocialResponse(contract, null), null);
});

test("a refinement on the whole answer still runs", () => {
  const contract = z.strictObject({ low: z.number(), high: z.number() }).refine((one) => one.high > one.low, "high must be higher");
  assert.deepEqual(parseSocialResponse(contract, { low: 1, high: 2, added_later: 1 })?.data, { low: 1, high: 2 });
  assert.equal(parseSocialResponse(contract, { low: 2, high: 1 }), null);
});

test("a build-and-sign answer is read exactly as declared, unknown field and all", () => {
  // What the reader signs: an unknown field means the server asked for something
  // they never saw, so the answer is refused rather than quietly trimmed.
  const signed = exactSocialResponse(z.strictObject({ bytes: z.string() }));
  assert.deepEqual(parseSocialResponse(signed, { bytes: "AA" })?.data, { bytes: "AA" });
  assert.equal(parseSocialResponse(signed, { bytes: "AA", added_later: 1 }), null);
});

test("an answer declared loose keeps the rest of itself, and is not trimmed", () => {
  // The sponsored transaction reads carry the rest of the server's answer on purpose.
  const loose = z.looseObject({ bytes: z.string() });
  assert.deepEqual(parseSocialResponse(loose, { bytes: "AA", kept: 1 })?.data, { bytes: "AA", kept: 1 });
});

test("a closed answer carrying transaction bytes is never made tolerant", () => {
  // The rule does not depend on the call site remembering to wrap: a contract
  // that names the bytes is read exactly wherever it is read from, including one
  // derived from a strict parent with `.extend()`.
  const signed = z.strictObject({ digest: z.string(), transaction_bytes: z.string() });
  assert.equal(parseSocialResponse(signed, { digest: "d", transaction_bytes: "AA", added_later: 1 }), null);
  const kind = z.strictObject({ digest: z.string() }).extend({ transaction_kind_bytes: z.string() });
  assert.equal(parseSocialResponse(kind, { digest: "d", transaction_kind_bytes: "AA", added_later: 1 }), null);
  // And an answer that carries no bytes is still read tolerantly.
  const plain = z.strictObject({ digest: z.string() });
  assert.deepEqual(parseSocialResponse(plain, { digest: "d", added_later: 1 })?.data, { digest: "d" });
});

test("a union, a list and what is nested in an answer all leave a later field out", () => {
  const union = z.xor([z.null(), z.strictObject({ kept: z.string() })]);
  assert.deepEqual(parseSocialResponse(union, null)?.data, null);
  assert.deepEqual(parseSocialResponse(union, { kept: "yes" })?.data, { kept: "yes" });
  assert.deepEqual(parseSocialResponse(union, { kept: "yes", added_later: 1 })?.data, { kept: "yes" });

  const rows = z.array(z.strictObject({ kept: z.string() }));
  assert.deepEqual(parseSocialResponse(rows, [{ kept: "yes" }])?.data, [{ kept: "yes" }]);
  assert.deepEqual(parseSocialResponse(rows, [{ kept: "yes", added_later: 1 }])?.data, [{ kept: "yes" }]);
});

test("a later field is left out at every depth, and a wrong value still refuses the answer", () => {
  const row = z.strictObject({ rank: z.number(), actor: z.discriminatedUnion("type", [z.strictObject({ type: z.literal("wallet"), address: z.string() }), z.strictObject({ type: z.literal("account"), callsign: z.string() })]), dev: z.strictObject({ sold: z.boolean() }).nullable() });
  const page = z.strictObject({ holders: z.array(row).readonly() }).readonly();
  const holder = { rank: 1, actor: { type: "account", callsign: "ada" }, dev: { sold: false } };
  const dev = { sold: false, added_later: 1 };
  const later = { holders: [holder, { ...holder, added_later: 1, actor: { ...holder.actor, added_later: 1 }, dev }], added_later: 1 };
  assert.deepEqual(parseSocialResponse(page, later)?.data, { holders: [holder, holder] });
  assert.equal(dev.added_later, 1, "the answer itself is not changed");
  assert.equal(parseSocialResponse(page, { holders: [{ ...holder, rank: "1", added_later: 1 }] }), null);
});

test("a union's later field is left out, but a field another member names is a wrong answer", () => {
  const live = z.union([z.strictObject({ state: z.string() }), z.strictObject({ state: z.string(), change: z.number() })]);
  assert.deepEqual(parseSocialResponse(live, { state: "sold", change: 5, added_later: 1 })?.data, { state: "sold", change: 5 });
  assert.equal(parseSocialResponse(live, { state: "sold", change: "5" }), null);
});

test("an answer with something to sign inside it is read exactly", () => {
  const plan = z.strictObject({ steps: z.array(z.strictObject({ transaction_bytes: z.string() })) });
  assert.equal(parseSocialResponse(plan, { steps: [{ transaction_bytes: "AA", added_later: 1 }] }), null);
});

test("an unknown field is left out however deep it sits: nested, in a row, in a record, in a union", () => {
  const contract = z.strictObject({
    rows: z.array(z.strictObject({ id: z.string(), by: z.xor([z.null(), z.strictObject({ name: z.string() })]) })),
    totals: z.strictObject({ usd: z.number() }).nullable(),
    days: z.record(z.string(), z.strictObject({ usd: z.number() })),
  });
  const known = { rows: [{ id: "a", by: null }, { id: "b", by: { name: "Bo" } }], totals: { usd: 1 }, days: { mon: { usd: 2 } } };
  const newer = {
    rows: [{ id: "a", by: null, added_later: 1 }, { id: "b", by: { name: "Bo", added_later: [1] } }],
    totals: { usd: 1, added_later: {} }, days: { mon: { usd: 2, added_later: null } }, added_later: 1,
  };
  const asSent = structuredClone(newer);
  assert.deepEqual(parseSocialResponse(contract, newer)?.data, known);
  assert.deepEqual(newer, asSent, "the answer itself is not changed");
  for (const broken of [
    { ...newer, totals: { usd: "1", added_later: {} } },
    { ...newer, rows: [{ by: null, added_later: 1 }] },
    { ...newer, rows: [{ id: "b", by: { name: 7, added_later: 1 } }] },
    { ...newer, days: { mon: { added_later: 1 } } },
  ]) assert.equal(parseSocialResponse(contract, broken), null, JSON.stringify(broken));
});

test("a field another member of a union names is a known field: a wrong one is never dropped", () => {
  const union = z.union([z.strictObject({ paid: z.string() }), z.strictObject({ paid: z.string(), refund: z.string() })]);
  assert.deepEqual(parseSocialResponse(union, { paid: "1", added_later: 1 })?.data, { paid: "1" });
  assert.deepEqual(parseSocialResponse(union, { paid: "1", refund: "2", added_later: 1 })?.data, { paid: "1", refund: "2" });
  assert.equal(parseSocialResponse(union, { paid: "1", refund: 2 }), null);
  assert.equal(parseSocialResponse(union, { paid: "1", refund: 2, added_later: 1 }), null);

  const kinds = z.xor([
    z.strictObject({ kind: z.literal("wallet"), address: z.string() }),
    z.strictObject({ kind: z.literal("account"), callsign: z.string() }),
  ]);
  assert.deepEqual(parseSocialResponse(kinds, { kind: "wallet", address: "0x1", callsign: "bo" })?.data, { kind: "wallet", address: "0x1" });
  assert.equal(parseSocialResponse(kinds, { kind: "team", address: "0x1", added_later: 1 }), null);
  const states = z.union([z.strictObject({ paid: z.string() }), z.strictObject({ paid: z.string(), state: z.literal("held") })]);
  assert.equal(parseSocialResponse(states, { paid: "1", state: "lost" }), null, "a refused value is not an unknown field");
});

test("a wallet receipt never loses its payment: without its kind, or with a wrong amount, it is refused", () => {
  const wallet = `0x${"1".repeat(64)}`;
  const other = `0x${"2".repeat(64)}`;
  const coin = { coin_type: `0x${"3".repeat(64)}::coin::COIN`, atoms: "100" };
  const plain = { digest: "d", timestamp: "2026-12-01T00:00:00.000Z", checkpoint: 5, payer: wallet, recipient: wallet, input: coin, output: coin, net_gas_mist: "1" };
  const credit = { extra_credit: { ...coin, atoms: "5" }, extra_recipient: other, paid_atoms: "105" };
  const read = (trade: object) => parseSocialResponse(routedHistorySchema, { address: wallet, scope: "single_router_history", through: 9, trades: [trade], skipped: 0, next: null })?.data.trades[0];
  assert.deepEqual(read({ ...plain, added_later: 1 }), plain);
  assert.deepEqual(read({ ...plain, ...credit, evidence: "extra_credit", added_later: 1 }), { ...plain, ...credit, evidence: "extra_credit" });
  assert.deepEqual(read({ ...plain, recipient: null, evidence: "output_unconfirmed", added_later: 1 }), { ...plain, recipient: null, evidence: "output_unconfirmed" });
  for (const wrong of [
    { ...plain, ...credit }, { ...plain, paid_atoms: 42, added_later: 1 }, { ...plain, evidence: "later" },
    { ...plain, ...credit, evidence: "extra_credit", paid_atoms: 105 }, { ...plain, ...credit, evidence: "later", added_later: 1 },
  ]) assert.equal(read(wrong), undefined, JSON.stringify(wrong));

  // The reader's own rule, where no contract says it: a missing kind rules no member out.
  const receipts = z.union([z.strictObject({ id: z.string() }), z.strictObject({ id: z.string(), kind: z.literal("paid"), paid: z.string() })]);
  assert.equal(parseSocialResponse(receipts, { id: "a", paid: "105" }), null);
});

test("an answer that carries what the reader signs, at any depth, is never trimmed", () => {
  const plan = z.strictObject({ steps: z.array(z.strictObject({ kind: z.string(), sponsorship: z.strictObject({ transaction_bytes: z.string() }) })) });
  const step = { kind: "launch", sponsorship: { transaction_bytes: "AA" } };
  assert.ok(parseSocialResponse(plan, { steps: [step] }));
  assert.equal(parseSocialResponse(plan, { steps: [step], added_later: 1 }), null);
  assert.equal(parseSocialResponse(plan, { steps: [{ ...step, sponsorship: { transaction_bytes: "AA", added_later: 1 } }] }), null);
});

/** Every closed object in `value`'s place gets one field more, as a newer server might send. */
function withNewFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withNewFields);
  if (typeof value !== "object" || value === null) return value;
  return { ...Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withNewFields(inner)])), added_later: true };
}

test("the wallet's PnL reads the same from a newer server, and still refuses a wrong amount", () => {
  const figures = { realized_usd: "1.00", unrealized_usd: null, total_usd: null };
  const pnl = { scope: "indexed_sale_coins", period: "since_launch", totals: figures, assets: [], history_complete: true, wallet_sync: { status: "ready", as_of_ms: 1, checkpoint: "1" } };
  const read = parseSocialResponse(socialPnlSchema, pnl);
  assert.ok(read, JSON.stringify(socialPnlSchema.safeParse(pnl).error?.issues));
  assert.deepEqual(parseSocialResponse(socialPnlSchema, withNewFields(pnl)), read);
  assert.equal(parseSocialResponse(socialPnlSchema, withNewFields({ ...pnl, totals: { ...figures, realized_usd: 1 } })), null);
});
