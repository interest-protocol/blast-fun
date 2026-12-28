import assert from "node:assert/strict";
import test from "node:test";

import { z } from "@blast/core/lib/zod.ts";

import { exactSocialResponse, parseSocialResponse, shownAnswer, type SocialResponseBody } from "./social-api.ts";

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

const readShown = <Body>(contract: SocialResponseBody<Body>, value: unknown) => parseSocialResponse(shownAnswer(contract), value);
const row = z.strictObject({ name: z.string(), count: z.number().min(1) });

test("an answer that is only shown leaves an unknown field out at any depth", () => {
  const contract = z.strictObject({ as_of: z.strictObject({ at: z.number() }), rows: z.array(row), by_name: z.record(z.string(), row) });
  const known = { as_of: { at: 1 }, rows: [{ name: "a", count: 1 }], by_name: { a: { name: "a", count: 1 } } };
  const answer = {
    as_of: { at: 1, later: "x" }, rows: [{ name: "a", count: 1, later: { deep: true } }],
    by_name: { a: { name: "a", count: 1, later: null } }, later: 1,
  };
  const before = structuredClone(answer);
  assert.deepEqual(readShown(contract, answer)?.data, known);
  assert.deepEqual(answer, before, "the answer itself is left as it came");
});

test("what is wrong in a shown answer is still refused, unknown fields or not", () => {
  const contract = z.strictObject({ rows: z.array(row) }).refine(({ rows }) => rows.length < 2, "one row at most");
  assert.equal(readShown(contract, { rows: [{ name: "a", later: 1 }] }), null);
  assert.equal(readShown(contract, { rows: [{ name: "a", count: "1", later: 1 }] }), null);
  assert.equal(readShown(contract, { rows: [{ name: "a", count: 0, later: 1 }] }), null);
  assert.equal(readShown(contract, { rows: [{ name: "a", count: 1, later: 1 }, { name: "b", count: 1 }] }), null);
  assert.equal(readShown(contract, null), null);
});

test("an unknown field in one of several shapes is left out only when the shape is certain", () => {
  const actor = z.xor([z.strictObject({ type: z.literal("account"), who: z.strictObject({ name: z.string() }) }), z.strictObject({ type: z.literal("address"), address: z.string() })]);
  const contract = z.strictObject({ actor: z.xor([z.null(), actor]) });
  assert.deepEqual(readShown(contract, { actor: { type: "account", who: { name: "a", later: 1 }, later: 1 } })?.data, { actor: { type: "account", who: { name: "a" } } });
  assert.equal(readShown(contract, { actor: { type: "a_new_kind", address: "0x1" } }), null);
  const unclear = z.strictObject({ one: z.xor([z.strictObject({ a: z.number() }), z.strictObject({ b: z.number() })]) });
  assert.equal(readShown(unclear, { one: { a: 1, b: 2 } }), null);
});

test("a declared field with a wrong value is not taken for an unknown one by an older shape", () => {
  const unread = z.xor([z.strictObject({ count: z.number() }), z.strictObject({ count: z.number(), newest: z.string() })]);
  assert.equal(readShown(unread, { count: 2, newest: 42 }), null);
  assert.equal(readShown(z.strictObject({ unread }), { unread: { count: 2, newest: 42 } }), null);
});

test("an unknown field is left out however deep it is itself", () => {
  let deep: unknown = 1;
  for (let i = 0; i < 100_000; i++) deep = [deep];
  assert.deepEqual(readShown(z.strictObject({ row }), { row: { name: "a", count: 1, later: deep } })?.data, { row: { name: "a", count: 1 } });
});

test("only a read that says so is loosened deeper in, and never one that names what is signed", () => {
  const contract = z.strictObject({ row });
  const answer = { row: { name: "a", count: 1, later: 1 } };
  assert.equal(parseSocialResponse(contract, answer), null);
  assert.deepEqual(readShown(contract, answer)?.data, { row: { name: "a", count: 1 } });
  const signed = z.strictObject({ transaction_bytes: z.string(), row });
  assert.equal(readShown(signed, { transaction_bytes: "AA", ...answer }), null);
  assert.equal(readShown(signed, { transaction_bytes: "AA", row: { name: "a", count: 1 }, later: 1 }), null);
  assert.equal(readShown(exactSocialResponse(contract), answer), null);
});
