import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Shared page copies run under `'unsafe-inline'` (see docs/security/page-cache.md):
 * an injected inline script would run there. The first defence is that the
 * app never prints text as HTML. This lists every raw-HTML sink in the web
 * app and core, with why each is safe, and fails when one is added, moved
 * between files, or removed, so a reviewer sees each change.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const SOURCES = ["apps/web/src/**/*.{ts,tsx}", "packages/core/src/**/*.{ts,tsx}"];
// Any write-capable spelling: `el.innerHTML = / +=`, `el["innerHTML"]`, `{ innerHTML }`, `srcDoc`, `document.writeln(`. A plain
// read compared with === is the only innerHTML use left out. Other objects' `.write(` (streams, databases) are not
// sinks, so a `document` alias calling `.write(` is left to review.
const SINK = /dangerouslySetInnerHTML|\b(?:inner|outer)HTML\b(?!\s*!?==)|insertAdjacentHTML|\bdocument\s*\.\s*write(?:ln)?\b|\.writeln\(|\bsrcdoc\b|createContextualFragment|\b(?:set|parse)HTMLUnsafe\b|new\s+DOMParser\b/gi;

/** File (from the repository root): number of sinks, and why each is safe. */
const KNOWN: Readonly<Record<string, readonly [number, string]>> = {
  "apps/web/src/app/layout.tsx": [2, "JSON-LD from source constants, and the covered pictures as JSON in a data block that never runs; `<` escaped in both"],
  "apps/web/src/components/PageCoins.tsx": [1, "the coin list as JSON in a data block that never runs, `<` escaped"],
  "apps/web/src/components/blast-ui/ShellPrefsBoot.tsx": [1, "static boot script constant"],
  "apps/web/src/components/shared-copy/SharedCopy.tsx": [1, "static boot script constant; the build time goes in a data attribute, not the script"],
  "apps/web/src/components/blast-ui/blocks/profile/PnlReplayCard.tsx": [1, "the Blast lockup, a source constant"],
};

/**
 * Source with its comments blanked, so a comment may name a sink without being one. Quoted and template strings
 * are kept whole, so "/*" or "//" inside a string hides nothing. (apps/web runs TypeScript 7, which has no
 * JavaScript compiler API to do this.) A lone apostrophe in JSX text or a quote in a regular expression literal can
 * shift its pairing; a shift that hides a sink also changes the counts below, so the inventory test still fails.
 */
function codeOf(source: string): string {
  return source.replace(/(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match) => (match.startsWith("/") ? " " : match));
}

test("a comment names no sink, and code beside a comment or a comment-like string is still read", () => {
  assert.equal(codeOf("// el.innerHTML = html;\n/**\n * el.innerHTML = html;\n */\nconst ok = 1;").match(SINK), null);
  assert.equal(codeOf("/* Render preview. */ element.innerHTML = html;").match(SINK)?.length, 1);
  assert.equal(codeOf('const start = "/*"; node.innerHTML = html; const end = "*/";').match(SINK)?.length, 1);
  assert.equal(codeOf('const url = "https://x.test"; el.innerHTML = html;').match(SINK)?.length, 1);
});

test("every raw-HTML sink in web and core is known and reviewed", () => {
  const found: Record<string, number> = {};
  for (const pattern of SOURCES) {
    const files = globSync(pattern, { cwd: ROOT });
    assert.ok(files.length > 0, `${pattern} matched no file: a moved source tree would pass unchecked`);
    for (const file of files) {
      if (/\.test\.tsx?$/.test(file)) continue;
      const source = codeOf(readFileSync(resolve(ROOT, file), "utf8"));
      const count = source.match(SINK)?.length ?? 0;
      if (count > 0) found[relative(".", file)] = count;
    }
  }
  const known = Object.fromEntries(Object.entries(KNOWN).map(([file, [count]]) => [file, count]));
  assert.deepEqual(found, known, "a raw-HTML sink changed: review it and update KNOWN with why it is safe");
});
