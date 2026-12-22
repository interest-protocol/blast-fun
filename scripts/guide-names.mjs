#!/usr/bin/env node
/**
 * The design guides name components, files, classes and tokens. A name the code no longer has sends the next person
 * looking for a part that is gone, or makes them build it again.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const GUIDES = [
  "docs/design-system/BLAST-DESIGN-SYSTEM.md",
  "docs/design-system/UI-CATALOG.md",
  ".claude/skills/blast-ui/SKILL.md",
  ".agents/skills/blast-frontend-review/SKILL.md",
  "apps/web/AGENTS.md",
  "apps/web/src/components/blast-ui/blocks/README.md",
];
const CODE = ["apps/web/src", "apps/web/e2e", "apps/web/scripts", "apps/web/test", "packages/core/src", "packages/server/src", "scripts"];
/** A token, a component, a function, or a file with its extension. Plain words and commands are not names of parts. */
const NAME = /--[a-z][\w-]*[a-z\d]|[\w/.-]+\.(?:tsx?|mjs|css|py)\b|\b[A-Z][a-z\d]+[A-Z]\w+|\b[a-z]+[A-Z]\w+/g;

/** Names inside `code marks` in `guide` that `code` never says. `code` holds the sources and their paths. */
export function missingNames(guide, code) {
  const missing = new Set();
  for (const [, marked] of guide.replace(/^```[\s\S]*?^```/gm, "").matchAll(/`([^`\n]+)`/g)) {
    if (/^(?:npm|npx|node|git|gh)\s/.test(marked)) continue;
    for (const [name] of marked.matchAll(NAME)) if (!code.includes(path.posix.basename(name))) missing.add(name);
  }
  return [...missing];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = CODE.flatMap((folder) => readdirSync(path.join(ROOT, folder), { recursive: true }).map((file) => `${folder}/${file}`))
    .filter((file) => /\.(?:tsx?|mjs|css|py|json)$/.test(file) && !file.includes("node_modules") && !/scripts\/guide-names\./.test(file));
  const code = [...files, ...files.map((file) => readFileSync(path.join(ROOT, file), "utf8"))].join("\n");
  const stale = GUIDES.flatMap((guide) => missingNames(readFileSync(path.join(ROOT, guide), "utf8"), code).map((name) => `${guide}: ${name}`));
  for (const line of stale) console.log(line);
  console.log(stale.length ? `${stale.length} names in the guides are gone from the code. Correct each.` : "Every name in the design guides exists.");
  process.exitCode = stale.length ? 1 : 0;
}
