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
/** `kit/Seg.tsx`, `@blast/core/web/format.ts`, or an ending: `*.example.tsx`, `.module.css`. */
const FILE = /[@\w/.*-]*\.(?:tsx?|mjs|css|py)\b/g;
/** A token, a component or a function. Plain words are not names of parts. */
const NAME = /--[a-z][\w-]*(?:[a-z\d]|-(?=\*))|\b[A-Z][a-z\d]+[A-Z]\w*|\b[a-z]+[A-Z]\w+/g;
/** `.err-code`, but not the `.dev.tsx` at the end of a file name or the `.map` of a value. */
const CLASS = /(?<![\w\])}/])\.[a-z][\w-]*(?![\w.(-])/g;

/** A package path is what an import says, since a package may serve another file under it. */
function fileExists(name, sources, code) {
  if (name.startsWith("@")) return code.includes(`"${name}"`);
  const ending = name.replace(/^\*/, "");
  if (ending.startsWith(".") && !ending.includes("/")) return sources.some(([file]) => file.endsWith(ending));
  const wanted = name.replace(/^(?:\.{0,2}\/)+/, "");
  return sources.some(([file]) => `/${file}`.endsWith(`/${wanted}`));
}

/** The whole word, outside a file's name: every other use of a component or function fails the type check once it is gone. */
const said = (name) => new RegExp(`(?<![\\w-])${RegExp.escape(name)}(?![\\w-]|\\.(?:module|example|tsx?|mjs|css)\\b)`);

/** A token anywhere but where a style reads it; for `--rd-*`, any that starts so. */
const set = (name) => new RegExp(`(?<![\\w-]|var\\(\\s*)${RegExp.escape(name)}${name.endsWith("-") ? "" : "(?![\\w-])"}`);

const styled = (name) => new RegExp(`(?<![\\w\\])}])${RegExp.escape(name)}(?![\\w-])`);

/**
 * What the app's own code says: a comment remembers names that are gone, and a test holds made-up ones. `global` is the
 * shared stylesheets alone, since a page's own `.ticker` is not the one a guide names.
 */
export function saidIn(sources) {
  const app = sources.filter(([file]) => !/\.(?:test|spec|testing)\.|(?:^|\/)(?:test|e2e)\//.test(file))
    .map(([file, text]) => [file, text.replace(/\/\*[\s\S]*?\*\/|(?<![:"'\w])\/\/.*$/gm, "")]);
  const join = (each) => each.map(([, text]) => text).join("\n");
  return { all: join(app), global: join(app.filter(([file]) => file.endsWith(".css") && !file.endsWith(".module.css"))) };
}

/** Each kind of name in one `code mark`, and how the code would hold it. */
function* namesIn(marked, sources, code) {
  for (const [name] of marked.matchAll(FILE)) yield [name, fileExists(name, sources, code.all)];
  const rest = marked.replace(FILE, " ");
  for (const [name] of rest.matchAll(NAME)) yield [name, (name.startsWith("--") ? set(name) : said(name)).test(code.all)];
  for (const [name] of rest.matchAll(CLASS)) yield [name, styled(name).test(code.global)];
  if (/^[A-Z][a-z\d]+$/.test(marked)) yield [marked, said(marked).test(code.all)];
}

/** Names inside `code marks` in `guide` that the code never says. `sources`: path and text of each file. */
export function missingNames(guide, sources, code = saidIn(sources)) {
  const missing = new Set();
  for (const [, marked] of guide.replace(/^```[\s\S]*?^```/gm, "").matchAll(/`([^`\n]+)`/g)) {
    if (/^(?:npm|npx|node|git|gh|python3|agent-browser)\s/.test(marked)) continue;
    for (const [name, found] of namesIn(marked, sources, code)) if (!found) missing.add(name);
  }
  return [...missing];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sources = CODE.flatMap((folder) => readdirSync(path.join(ROOT, folder), { recursive: true }).map((file) => `${folder}/${file}`))
    .filter((file) => /\.(?:tsx?|mjs|css|py|json)$/.test(file) && !file.includes("node_modules"))
    .map((file) => [file, readFileSync(path.join(ROOT, file), "utf8")]);
  const code = saidIn(sources);
  const stale = GUIDES.flatMap((guide) => missingNames(readFileSync(path.join(ROOT, guide), "utf8"), sources, code).map((name) => `${guide}: ${name}`));
  for (const line of stale) console.log(line);
  console.log(stale.length ? `${stale.length} names in the guides are gone from the code. Correct each; write a command's flag with its command.` : "Every name in the design guides exists.");
  process.exitCode = stale.length ? 1 : 0;
}
