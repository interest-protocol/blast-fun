// Which files a set of entry files loads, and whether every import in a tree still resolves.
import path from "node:path";

const TEST = /\.(test|integration|external|spec|bench)\.[mc]?tsx?$|\.test\.|\/(test|tests|e2e|__tests__|fixtures?|loadtest)\//;
export const isTest = (file) => TEST.test(file);
const isCode = (file) => /\.(tsx?|mts|mjs|js)$/.test(file);
const ENDINGS = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".json", "/index.ts", "/index.tsx"];
/** `exports` of packages/core/package.json that rename a path. */
const CORE_NAMES = {
  "web/format.ts": "lib/format.ts",
  "web/exact-amount.ts": "lib/exact-amount.ts",
  "web/card-brand.ts": "modules/mission-control/card-renderer/card-brand.ts",
  "web/card-editions.ts": "modules/mission-control/card-renderer/editions.ts",
  "web/launchpad-read.ts": "modules/launchpad-contract/read.ts",
};

function workspacePath(spec) {
  if (spec.startsWith("@blast/server/")) return `packages/server/src/${spec.slice(14)}`;
  if (spec.startsWith("@blast/core/")) {
    const rest = spec.slice(12);
    return `packages/core/src/${CORE_NAMES[rest] ?? rest.replace(/^web\/contracts\//, "modules/social/contracts/")}`;
  }
  if (spec.startsWith("#web/scripts/") || spec.startsWith("#web/test/")) return `apps/web/${spec.slice(5)}`;
  if (spec.startsWith("#web/")) return `apps/web/src/${spec.slice(5)}`;
  return undefined;
}

export function resolve(source, from, spec) {
  const wanted = spec.startsWith(".") ? path.posix.join(path.posix.dirname(from), spec) : workspacePath(spec);
  if (!wanted) return undefined;
  const clean = path.posix.normalize(wanted.replace(/[?#].*$/, ""));
  for (const end of ENDINGS) if (source.has(clean + end)) return clean + end;
  if (clean.endsWith(".js")) for (const end of [".ts", ".tsx"]) if (source.has(clean.replace(/\.js$/, end))) return clean.replace(/\.js$/, end);
  return null;
}

const IMPORT = /(?:from\s*|import\s*\(\s*|import\s+|require\(\s*|new URL\(\s*)(['"`])([^'"`\n$]+)\1/g;

export function closure(source, prefixes) {
  const seen = new Set(source.files.filter((f) => prefixes.some((p) => f.startsWith(p)) && !isTest(f)));
  const queue = [...seen];
  while (queue.length) {
    const file = queue.pop();
    if (!isCode(file)) continue;
    for (const [, , spec] of source.read(file).matchAll(IMPORT)) {
      const target = resolve(source, file, spec);
      if (target && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return seen;
}

/** `text` with every import of a moved file pointing at its new path. */
export function redirectImports(source, file, text, moved) {
  return text.replace(IMPORT, (whole, quote, spec) => {
    const target = resolve(source, file, spec);
    const to = target && moved.get(target);
    if (!to) return whole;
    const next = spec.replace(path.posix.basename(target), path.posix.basename(to));
    return whole.replace(quote + spec + quote, quote + next + quote);
  });
}

/** The file a test is about: same path without the test words. */
export function subjectOf(file, exists) {
  const stem = file.replace(/\.(test|integration|external|spec|bench)(?=\.)/g, "").replace(/\.tsx?$/, "");
  return [".ts", ".tsx"].map((end) => stem + end).find((f) => f !== file && exists(f));
}

const NAMED = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g;

function exportsOf(source, file, cache, trail = new Set()) {
  if (cache.has(file)) return cache.get(file);
  if (trail.has(file)) return { names: new Set(), open: true };
  trail.add(file);
  const text = source.read(file);
  const names = new Set();
  let open = false;
  for (const m of text.matchAll(/(?:^|\n)\s*export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:const\s+enum|const|let|var|function\*?|class|type|interface|enum|namespace)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of text.matchAll(/(?:^|\n)\s*export\s+(?:const|let)\s*\{([^}]*)\}\s*=/g)) for (const part of m[1].split(",")) names.add(part.split(":").pop().split("=")[0].trim());
  for (const m of text.matchAll(/(?:^|\n)\s*export\s+(?:type\s+)?\{([^}]*)\}/g)) for (const part of m[1].replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "").split(",")) names.add(part.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop());
  for (const m of text.matchAll(/(?:^|\n)\s*export\s+(?:type\s+)?\*\s*(as\s+([\w$]+)\s*)?from\s*(['"])([^'"]+)\3/g)) {
    if (m[2]) { names.add(m[2]); continue; }
    const target = resolve(source, file, m[4]);
    if (!target || !isCode(target)) { open = true; continue; }
    const inner = exportsOf(source, target, cache, trail);
    inner.names.forEach((n) => names.add(n));
    open ||= inner.open;
  }
  const value = { names, open };
  cache.set(file, value);
  return value;
}

const isOurCode = (file) => isCode(file) && /^(apps|packages|scripts|agents)\//.test(file);
const namesIn = (list) => list.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "").split(",").map((part) => part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]);

/** The imported names of one file that the loaded file does not export. */
function missingNames(source, file, text, cache) {
  const lines = [];
  for (const [, list, , spec] of text.matchAll(NAMED)) {
    const target = resolve(source, file, spec);
    if (!target || !isCode(target)) continue;
    const { names, open } = exportsOf(source, target, cache);
    if (open) continue;
    const missing = namesIn(list).filter((name) => name && name !== "default" && !names.has(name));
    lines.push(...missing.map((name) => `${file}: takes ${name} from ${target}, which does not export it`));
  }
  return lines;
}

function brokenImports(source, files) {
  const cache = new Map();
  const lines = new Set();
  for (const file of files) {
    const text = source.read(file);
    for (const [, , spec] of text.matchAll(IMPORT)) if (resolve(source, file, spec) === null) lines.add(`${file}: loads ${spec}, which is not there`);
    missingNames(source, file, text, cache).forEach((line) => lines.add(line));
  }
  return lines;
}

/** Broken imports of the merged tree that neither `main` nor `dev` already had in the same file. */
export function checkImports(merged, ...known) {
  const found = brokenImports(merged, merged.files.filter(isOurCode));
  const files = new Set([...found].map((line) => line.split(":")[0]));
  for (const source of known) for (const line of brokenImports(source, source.files.filter((file) => files.has(file)))) found.delete(line);
  return [...found].sort();
}
