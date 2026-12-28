import assert from "node:assert/strict";
import test from "node:test";

import { z } from "@blast/core/lib/zod.ts";

import { exactSocialResponse, parseSocialResponse, readSocialAnswer } from "./social-api.ts";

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

test("a contract that is not an object is left exactly as it is", () => {
  const union = z.xor([z.null(), z.strictObject({ kept: z.string() })]);
  assert.deepEqual(parseSocialResponse(union, null)?.data, null);
  assert.deepEqual(parseSocialResponse(union, { kept: "yes" })?.data, { kept: "yes" });
  // A union has no top-level keys of its own, so its closed branch still refuses an unknown field.
  assert.equal(parseSocialResponse(union, { kept: "yes", added_later: 1 }), null);

  const rows = z.array(z.strictObject({ kept: z.string() }));
  assert.deepEqual(parseSocialResponse(rows, [{ kept: "yes" }])?.data, [{ kept: "yes" }]);
  assert.equal(parseSocialResponse(rows, [{ kept: "yes", added_later: 1 }]), null);
});

const coin = z.strictObject({ symbol: z.string(), price: z.strictObject({ usd: z.string() }).nullable() });
const board = z.strictObject({
  rows: z.array(z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("coin"), coin }), z.strictObject({ kind: z.literal("note"), text: z.string() })])),
  owner: z.xor([z.null(), z.strictObject({ name: z.string() }), z.strictObject({ name: z.string(), age: z.number() })]),
});
const BOARD = { rows: [{ kind: "coin", coin: { symbol: "MOON", price: { usd: "1" } } }, { kind: "note", text: "hi" }], owner: { name: "a", age: 3 } };

test("an answer that is only read is read whole when a newer server says more inside it", () => {
  const newer = {
    rows: [{ kind: "coin", later: 1, coin: { symbol: "MOON", later: 1, price: { usd: "1", later: 1 } } }, { kind: "note", text: "hi", later: 1 }],
    owner: { name: "a", age: 3, later: 1 }, later: 1,
  };
  assert.deepEqual(readSocialAnswer(board, newer)?.data, BOARD, "every known field is kept, also of the longer of two like members");
  assert.equal(newer.rows[0]!.later, 1, "the answer itself is left as it came");
  const either = z.union([z.strictObject({ text: z.string() }), z.strictObject({ coin })]);
  assert.deepEqual(readSocialAnswer(either, { coin: { symbol: "MOON", price: null, later: 1 } })?.data, { coin: { symbol: "MOON", price: null } });
  assert.deepEqual(readSocialAnswer(z.array(coin), [{ symbol: "MOON", price: null, later: 1 }])?.data, [{ symbol: "MOON", price: null }]);
});

test("an answer that is wrong inside is still refused, whatever else a newer server says", () => {
  assert.equal(readSocialAnswer(board, { ...BOARD, rows: [{ kind: "coin", later: 1, coin: { symbol: 5, price: null } }] }), null);
  assert.equal(readSocialAnswer(board, { ...BOARD, rows: [{ kind: "new", later: 1 }] }), null);
  assert.equal(readSocialAnswer(board, { ...BOARD, owner: { later: 1 } }), null);
  assert.equal(readSocialAnswer(board, { ...BOARD, owner: { name: "a", age: "3" } }), null, "a field one member knows is wrong, not new");
  assert.equal(readSocialAnswer(board, { ...BOARD, owner: { name: "a", age: "3", later: 1 } }), null);
});

test("an answer that holds transaction bytes gets no leave for an unknown field inside it", () => {
  const signed = z.strictObject({ payment: z.strictObject({ transaction_bytes: z.string() }) });
  assert.deepEqual(readSocialAnswer(signed, { payment: { transaction_bytes: "AA" } })?.data, { payment: { transaction_bytes: "AA" } });
  assert.equal(readSocialAnswer(signed, { payment: { transaction_bytes: "AA", later: 1 } }), null);
  const wrapped = exactSocialResponse(z.strictObject({ message: z.string() }));
  assert.equal(readSocialAnswer(wrapped, { message: "sign", later: 1 }), null);
});

test("an answer that says whose a part is where nothing is expected is refused: it may be somebody else's", () => {
  const page = z.strictObject({ address: z.string(), pnl: z.strictObject({ usd: z.string() }) });
  assert.equal(readSocialAnswer(page, { address: "0xa", pnl: { usd: "5", address: "0xb" } }), null);
  assert.deepEqual(readSocialAnswer(page, { address: "0xa", pnl: { usd: "5", later: 1 } })?.data, { address: "0xa", pnl: { usd: "5" } });
});

test("a row keeps its kind however many new fields it has, and a damaged one never passes as the plainer kind", () => {
  const receipt = z.union([z.strictObject({ paid: z.string() }), z.strictObject({ paid: z.string(), credit: z.strictObject({ usd: z.string().min(1) }) })]);
  const credit = { usd: "3", a: 1, b: 1, c: 1, d: 1, e: 1 };
  assert.deepEqual(readSocialAnswer(receipt, { paid: "1", credit })?.data, { paid: "1", credit: { usd: "3" } });
  assert.equal(readSocialAnswer(receipt, { paid: "1", credit: { ...credit, usd: "" } }), null);
});

test("a post that only names a signed field is read like any other", () => {
  const feed = z.strictObject({ rows: z.array(z.strictObject({ text: z.string() })) });
  assert.deepEqual(readSocialAnswer(feed, { rows: [{ text: "transaction_bytes", later: 1 }] })?.data, { rows: [{ text: "transaction_bytes" }] });
});
