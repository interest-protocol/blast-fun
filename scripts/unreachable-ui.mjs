// Web files no route can open. A screen that is unhooked but left behind still passes lint and tests, so it gets
// copied from, restyled and reviewed as if traders saw it. `node scripts/unreachable-ui.mjs` lists them.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const NEXT_FILE = /^src\/app\/(?!(?:.*\/)?_)(?:.*\/)?(?:(?:page|layout|route|template|default|error|global-error|not-found|loading|sitemap|robots|manifest)|(?:opengraph-image|twitter-image|icon|apple-icon)\d*)\.[jt]sx?$/;
const OTHER_ENTRY = /^(?:src\/(?:proxy|instrumentation|instrumentation-client)\.ts|next\.config\.[mc]?[jt]s|(?:scripts|analytics|loadtest)\/.*)$/;
/** A spec, unit or browser, and its helpers check what traders see; they never make a file one of those things. */
const TEST = /\.(?:test|spec|testing)\.(?:tsx?|mjs)$|^(?:test|e2e)\//;
const CODE = /\.[cm]?[jt]sx?$/;
export const isSource = (file) => CODE.test(file) || /\.(?:css|json)$/.test(file);
/** The catalog and its data: they show live components and are never what makes one live. */
const CATALOG = /\.example[.-]|\.dev\.tsx$|\/example-|\/kit\/catalog\/|^src\/app\/dev\//;
/** Kept on purpose, each with its reason. Every other file has to earn its place through a route. */
export const KEPT = new Set([
  // Read by tests alone.
  "src/lib/query/test-client.ts",
  "src/components/blast-ui/spacing-ledger.ts",
  "src/components/blast-ui/spacing-scale.ts",
  // The saved-layout route still validates old Blast mode layouts; its codec's tests drive it through this store.
  "src/components/social/blast-mode/workspace/model.ts",
  // Sound effects are off, not gone: `FeelProvider` keeps their saved settings for when they return.
  "src/components/blast-feel/feel-cues.ts",
  "src/components/blast-feel/feel-mount.ts",
  "src/components/blast-feel/feel-synth.ts",
  "src/components/blast-feel/sound-mix.ts",
  "src/components/blast-feel/sound-packs.ts",
]);

const isEntry = (file) => (NEXT_FILE.test(file) || OTHER_ENTRY.test(file)) && !TEST.test(file) && !CATALOG.test(file);

const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"];

function resolve(sources, from, specifier) {
  let target = null;
  if (specifier.startsWith("#web/")) target = specifier.slice(5).replace(/^(?!test\/|scripts\/)/, "src/");
  else if (/^\.{1,2}\//.test(specifier)) target = path.posix.join(path.posix.dirname(from), specifier);
  if (!target) return null;
  return EXTENSIONS.map((extension) => target + extension).find((file) => sources.has(file)) ?? null;
}

/** `import type`, `export type` and a list whose every name is a `type`: nothing is loaded when the app runs. */
function typeOnly(node) {
  const clause = ts.isImportDeclaration(node) ? node.importClause : node;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const names = ts.isImportDeclaration(node) ? !clause.name && clause.namedBindings : clause.exportClause;
  return Boolean(names && names.elements?.length && names.elements.every((element) => element.isTypeOnly));
}

const DECLARES_TYPES = [ts.SyntaxKind.InterfaceDeclaration, ts.SyntaxKind.TypeAliasDeclaration, ts.SyntaxKind.ModuleDeclaration,
  ts.SyntaxKind.ImportDeclaration, ts.SyntaxKind.ExportDeclaration];

/** What a file names: `uses` when it runs, `types` only when it is checked, `computed` paths nobody can follow. */
function readUses(file, text) {
  if (file.endsWith(".json")) return { uses: [], types: [], computed: [], runs: true };
  if (!CODE.test(file)) return { uses: [...text.matchAll(/["']([^"'\s]+)["']/g)].map(([, name]) => name), types: [], computed: [], runs: true };
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const uses = [], types = [], computed = [];
  const line = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      (typeOnly(node) ? types : uses).push(node.moduleSpecifier.text);
      return;
    }
    if (ts.isImportTypeNode(node)) {
      types.push(node.argument.literal?.text ?? "");
      return;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && !ts.isStringLiteralLike(node.arguments[0])) {
      computed.push(line(node));
    }
    if (ts.isStringLiteralLike(node)) uses.push(node.text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { uses, types, computed, runs: source.statements.some((statement) => !DECLARES_TYPES.includes(statement.kind)) };
}

function reachable(sources, readsOf, named) {
  const live = new Set([...sources.keys()].filter(isEntry));
  for (const file of live) {
    for (const specifier of named(readsOf(file))) {
      const target = resolve(sources, file, specifier);
      if (target) live.add(target);
    }
  }
  return live;
}

/**
 * `sources`: path in `apps/web` → text. Every project path in a string counts as a use, so `import()`, `new URL(...)`,
 * `composes` and `@import` are all followed. A type import keeps a file of types, never one that runs: a component is
 * not used because its props are. `computed` lists each `import()` in the app whose path is not a plain string: what it
 * opens cannot be known, so nothing may be called unreachable until it names its file.
 */
export function inspectUi(sources, kept = KEPT) {
  const read = new Map();
  const readsOf = (file) => {
    if (!read.has(file)) read.set(file, readUses(file, sources.get(file)));
    return read.get(file);
  };
  const runs = reachable(sources, readsOf, ({ uses }) => uses);
  const named = reachable(sources, readsOf, ({ uses, types }) => [...uses, ...types]);
  const live = (file) => runs.has(file) || (named.has(file) && !readsOf(file).runs);
  return {
    computed: [...runs].filter((file) => file.startsWith("src/"))
      .flatMap((file) => readsOf(file).computed.map((line) => `${file}:${line}`)).sort(),
    unreachable: [...sources.keys()].filter((file) => file.startsWith("src/") && !file.endsWith(".json")
      && !live(file) && !TEST.test(file) && !CATALOG.test(file) && !kept.has(file)).sort(),
  };
}

export function webSources() {
  const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate"], { cwd: web, encoding: "utf8", maxBuffer: 1 << 28 }).split("\n");
  const sources = new Map();
  for (const file of files) {
    if (!isSource(file)) continue;
    try {
      sources.set(file, readFileSync(path.join(web, file), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error; // Deleted in the working tree, not yet in the index.
    }
  }
  return sources;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { computed, unreachable } = inspectUi(webSources());
  for (const place of computed) console.log(`apps/web/${place} imports a computed path. Name the file, so this check can follow it.`);
  if (computed.length === 0) for (const file of unreachable) console.log(`apps/web/${file}`);
  if (computed.length === 0 && unreachable.length) {
    console.log(`${unreachable.length} web files no route can reach. Delete each with its tests and catalog example, or mount it.`);
  }
  const clean = computed.length === 0 && unreachable.length === 0;
  if (clean) console.log("Every web file is reachable from a route.");
  process.exitCode = clean ? 0 : 1;
}
