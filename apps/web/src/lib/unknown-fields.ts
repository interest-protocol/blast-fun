/**
 * Reads a server answer that carries a field this page has never heard of.
 *
 * The API goes live before the website at every release, and an open tab is
 * older still, so a new field must not cost the reader the whole answer (Jose,
 * 2026-12-04: "schemas should not throw with unknown fields only wrong fields
 * to allow additive features to be shipped fast"). The contracts stay closed;
 * the unknown fields are taken out of a copy, at any depth, and the contract
 * reads that copy. A missing field, a wrong type and a refused value still
 * refuse the answer.
 */

type Path = readonly PropertyKey[];

/** The part of a Zod issue this reads, by shape: `@blast/core` has its own copy of the library. */
type Issue = Readonly<{ code?: string; path: Path; keys?: readonly string[]; errors?: readonly (readonly Issue[])[] }>;

type Parsed<Body> = { success: true; data: Body } | { success: false; error?: unknown };

export type AnswerContract<Body> = { safeParse: (value: unknown) => Parsed<Body> };

/**
 * What the reader signs, or the sponsor signed for them. An answer that holds
 * one, however deep, is never trimmed: an unknown field there means the server
 * asked for something the reader did not see.
 */
export const SIGNED_FIELDS: readonly string[] = ["transaction_bytes", "transaction_kind_bytes", "sponsor_signature", "transaction"];

function carriesSigned(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return value.some(carriesSigned);
  return Object.entries(value).some(([key, inner]) => SIGNED_FIELDS.includes(key) || carriesSigned(inner));
}

type Def = Readonly<{
  type: string; shape?: Readonly<Record<string, Schema>>; options?: readonly Schema[]; items?: readonly Schema[]; values?: readonly unknown[];
  element?: Schema; valueType?: Schema; innerType?: Schema; in?: Schema; out?: Schema; left?: Schema; right?: Schema; getter?: () => Schema;
}>;
type Schema = Readonly<{ def: Def }>;

const fieldOf = (value: unknown, key: PropertyKey): unknown => (typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined);

/**
 * Whether a fixed value (`kind: "wallet"`) says the answer is not this member of a union. The field in question
 * cannot say so itself, and neither can a missing one: the answer may be this member with its `kind` lost.
 */
function isOtherKind({ def: { shape } }: Schema, value: unknown, field: PropertyKey): boolean {
  return !!shape && Object.entries(shape).some(([key, { def }]) => {
    const kind = fieldOf(value, key);
    return key !== field && def.type === "literal" && kind !== undefined && !def.values?.includes(kind);
  });
}

/**
 * Whether the contract names this field in any form the answer can take. One
 * member of a union calls the fields of the others unrecognized, so a refund
 * with a wrong amount would otherwise be dropped and read as no refund.
 */
function isNamed({ def }: Schema, value: unknown, field: Path): boolean {
  const [key, ...rest] = field;
  if (key === undefined) return true;
  const inside = (schema: Schema | undefined) => !!schema && isNamed(schema, fieldOf(value, key), rest);
  if (def.shape) return Object.hasOwn(def.shape, key) && inside(def.shape[String(key)]);
  if (def.options) return def.options.some((member) => !isOtherKind(member, value, key) && isNamed(member, value, field));
  if (def.element ?? def.valueType) return inside(def.element ?? def.valueType);
  if (def.items) return inside(def.items[Number(key)]);
  return [def.innerType, def.in, def.out, def.left, def.right, def.getter?.()].some((schema) => !!schema && isNamed(schema, value, field));
}

type Unknown = (field: Path) => boolean;

/** The fields to leave out, or null when anything else is wrong with the answer. */
function unknownFields(issues: readonly Issue[], isUnknown: Unknown, at: Path = []): Path[] | null {
  const fields: Path[] = [];
  for (const issue of issues) {
    const place = [...at, ...issue.path];
    const found = issue.code === "invalid_union" ? unionFields(issue.errors ?? [], isUnknown, place)
      : issue.code === "unrecognized_keys" ? (issue.keys ?? []).map((key) => [...place, key]) : null;
    if (!found?.length || !found.every(isUnknown)) return null;
    fields.push(...found);
  }
  return fields.length > 0 ? fields : null;
}

/** Those of the first member that refuses unknown fields only. */
function unionFields(members: readonly (readonly Issue[])[], isUnknown: Unknown, at: Path): Path[] | null {
  for (const member of members) {
    const found = unknownFields(member, isUnknown, at);
    if (found) return found;
  }
  return null;
}

function leaveOut(value: unknown, field: Path): boolean {
  const holder = field.slice(0, -1).reduce(fieldOf, value);
  const key = field.at(-1)!;
  return typeof holder === "object" && holder !== null && Object.hasOwn(holder, key) && Reflect.deleteProperty(holder, key);
}

export function readWithoutUnknownFields<Body>(contract: AnswerContract<Body>, value: unknown): Parsed<Body> {
  let parsed = contract.safeParse(value);
  if (parsed.success || !("def" in contract) || carriesSigned(value)) return parsed;
  const isUnknown = (field: Path) => !isNamed(contract as Schema, value, field);
  let known: unknown;
  // One pass reports every unknown field, except those inside a union member or behind a transform.
  while (!parsed.success) {
    const fields = unknownFields((parsed.error as { issues?: readonly Issue[] } | undefined)?.issues ?? [], isUnknown);
    if (!fields) return parsed;
    known ??= structuredClone(value);
    if (!fields.every((field) => leaveOut(known, field))) return parsed;
    parsed = contract.safeParse(known);
  }
  return parsed;
}
