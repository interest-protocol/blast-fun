import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Shared page copies run under `'unsafe-inline'` (docs/security/page-cache.md):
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
  "apps/web/src/app/layout.tsx": [1, "JSON-LD from source constants, `<` escaped"],
  "apps/web/src/components/blast-ui/ShellPrefsBoot.tsx": [1, "static boot script constant"],
  "apps/web/src/components/shared-copy/SharedCopy.tsx": [1, "static boot script constant; the build time goes in a data attribute, not the script"],
  "apps/web/src/components/social/blast-mode/workspace/WorkspaceRestoreCover.tsx": [2, "an empty string and a static boot script constant"],
};

/**
 * Source with its comments removed, so a comment may name a sink without being one: a block comment closed on its
 * line (the code after it stays), then whole lines that are `//` comments or inside a block comment. A "//" inside
 * code (a URL) never hides the rest of its line.
 */
function codeOf(source: string): string {
  return source.replace(/\/\*.*?\*\//g, "").replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
}

test("a comment names no sink, and code after a closed block comment is still read", () => {
  assert.equal(codeOf("// el.innerHTML = html;\n * el.innerHTML = html;").match(SINK), null);
  assert.equal(codeOf("/* Render preview. */ element.innerHTML = html;").match(SINK)?.length, 1);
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
