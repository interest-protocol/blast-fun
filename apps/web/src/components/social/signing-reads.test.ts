import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/**
 * Every answer the reader signs is read exactly as declared.
 *
 * `parseSocialResponse` ignores a field this bundle has never heard of, so a
 * field the server adds does not break the tab that is open when it ships. An
 * answer that carries transaction bytes is the one place where that is the
 * wrong answer: an unknown field there means the server asked for something
 * the reader never saw before signing, and refusing is correct. Those reads opt
 * out with `exactSocialResponse`.
 *
 * This finds the contracts by the bytes they carry rather than by a list, so a
 * new signing answer, or a new call site for an old one, cannot quietly become
 * tolerant. It reads source text on purpose: what it is pinning is the call
 * site, which no runtime assertion can see.
 */

const HERE = import.meta.dirname;
// Every module's contracts, not only the social ones: the sponsored transaction
// answers live under `presale`.
const CONTRACTS = path.resolve(HERE, "../../../../../packages/core/src/modules");
const WEB_SRC = path.resolve(HERE, "../../..");

/** The fields that make an answer something the reader signs. */
const SIGNED_FIELDS = ["transaction_kind_bytes", "transaction_bytes"];

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(full));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) found.push(full);
  }
  return found;
}

/** Each exported declaration in a contract file, as its own block of source. */
function declarations(text: string): { name: string; body: string }[] {
  const parts = text.split(/\bexport const /g).slice(1);
  return parts.map((part) => ({ name: part.split(/[^A-Za-z0-9_]/, 1)[0] ?? "", body: part }));
}

/** Every contract that carries transaction bytes, by the bytes rather than by a list. */
function signingContracts(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of sourceFiles(CONTRACTS)) {
    if (file.endsWith(".test.ts")) continue;
    for (const { name, body } of declarations(readFileSync(file, "utf8"))) {
      if (name.endsWith("Schema") && SIGNED_FIELDS.some((field) => body.includes(field))) found.set(name, body);
    }
  }
  return found;
}

/** Each `callSocialApi` call in `file`, as its own slice of source. */
function socialCalls(text: string): string[] {
  const calls: string[] = [];
  let at = text.indexOf("callSocialApi(");
  while (at !== -1) {
    const end = text.indexOf(");", at);
    calls.push(text.slice(at, end === -1 ? undefined : end));
    at = text.indexOf("callSocialApi(", at + 1);
  }
  return calls;
}

/** Where one of `closed` is read without opting out of the tolerance. */
function unwrappedReads(closed: readonly string[]): string[] {
  const unwrapped: string[] = [];
  for (const file of sourceFiles(WEB_SRC)) {
    if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
    for (const call of socialCalls(readFileSync(file, "utf8"))) {
      const named = closed.filter((name) => call.includes(name) && !call.includes(`exactSocialResponse(${name})`));
      for (const name of named) unwrapped.push(`${path.relative(WEB_SRC, file)}: ${name}`);
    }
  }
  return unwrapped;
}

test("every answer carrying transaction bytes is read exactly as declared", () => {
  const signing = signingContracts();

  // The search itself must keep working: these four are the answers we know carry bytes.
  for (const known of ["socialClaimSchema", "launchClaimSchema", "socialCommitBuildSchema", "sponsoredTransactionSchema"]) {
    assert.ok(signing.has(known), `${known} is no longer found by its bytes; fix this search`);
  }

  // Only a closed object is made tolerant, so only a closed one has to opt out.
  // A contract declared `.loose()` keeps the rest of the answer on purpose, and a
  // plain object has always dropped an unknown key (unchanged by this reader).
  const closed = [...signing].filter(([, body]) => body.includes("strictObject")).map(([name]) => name);
  assert.ok(closed.length > 0, "no closed signing contract found; fix this search");

  assert.deepEqual(
    unwrappedReads(closed),
    [],
    "these reads sign what the server answers, so they must be wrapped in exactSocialResponse(...)",
  );
});
