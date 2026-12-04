import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { readsExactly, type SocialResponseBody } from "./social-api.ts";

/**
 * Every answer the reader signs is read exactly as declared.
 *
 * `parseSocialResponse` ignores a top-level field this bundle has never heard
 * of, so a field the server adds does not break the tab that is open when it
 * ships. An answer carrying transaction bytes is the one place where that is
 * the wrong answer: an unknown field there means the server asked for something
 * the reader never saw before signing, and refusing is correct.
 *
 * This finds those contracts by the bytes they carry rather than by a list, and
 * asks the reader itself, so a new signing answer, a contract derived from a
 * strict parent, one read under a local name and one read by a helper of its
 * own are all covered — the guarantee does not rest on remembering to wrap a
 * call site.
 */

const MODULES = path.resolve(import.meta.dirname, "../../../../../packages/core/src/modules");

/** The fields that make an answer something the reader signs. */
const SIGNED_FIELDS = ["transaction_bytes", "transaction_kind_bytes"];

function contractFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...contractFiles(full));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) found.push(full);
  }
  return found;
}

type ObjectDef = { type?: string; shape?: Record<string, unknown>; catchall?: { def?: { type?: string } } };

/** A closed object contract that carries transaction bytes, or null. */
function signingContract(value: unknown): SocialResponseBody<unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  const def = (value as { def?: ObjectDef }).def;
  if (!def || def.type !== "object" || def.catchall?.def?.type !== "never") return null;
  if (typeof (value as { safeParse?: unknown }).safeParse !== "function") return null;
  const shape = def.shape;
  if (!shape || !SIGNED_FIELDS.some((field) => field in shape)) return null;
  return value as SocialResponseBody<unknown>;
}

test("every answer carrying transaction bytes is read exactly as declared", async () => {
  const signing: string[] = [];
  const tolerant: string[] = [];
  for (const file of contractFiles(MODULES)) {
    const loaded: Record<string, unknown> = await import(file);
    for (const [name, value] of Object.entries(loaded)) {
      const contract = signingContract(value);
      if (!contract) continue;
      signing.push(name);
      if (!readsExactly(contract)) tolerant.push(`${path.relative(MODULES, file)}: ${name}`);
    }
  }

  // The search itself must keep working.
  for (const known of ["socialClaimSchema", "launchClaimSchema", "socialCommitBuildSchema"]) {
    assert.ok(signing.includes(known), `${known} is no longer found by its bytes; fix this search`);
  }

  assert.deepEqual(
    tolerant,
    [],
    "these answers carry what the reader signs, so they must be read exactly as declared",
  );
});
