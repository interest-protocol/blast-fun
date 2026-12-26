// Web files no route can open. A screen that is unhooked but left behind still passes lint and tests, so it gets
// copied from, restyled and reviewed as if traders saw it. `node scripts/unreachable-ui.mjs` lists them.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { git } from "./eslint/git-env.mjs";

/** `page.dev.tsx` is a page still open on dev alone (`pageExtensions` in the Next config). */
const NEXT_FILE = /^src\/app\/(?!(?:.*\/)?_)(?:.*\/)?(?:(?:page(?:\.dev)?|layout|route|template|default|error|global-error|not-found|loading|sitemap|robots|manifest)|(?:opengraph-image|twitter-image|icon|apple-icon)\d*)\.[jt]sx?$/;
const OTHER_ENTRY = /^(?:src\/(?:proxy|instrumentation|instrumentation-client)\.ts|next\.config\.[mc]?[jt]s|(?:scripts|analytics|loadtest)\/.*)$/;
/** A spec, unit or browser, and its helpers check what traders see; they never make a file one of those things. */
const TEST = /\.(?:test|spec|testing)\.(?:tsx?|mjs)$|^(?:test|e2e)\//;
const CODE = /\.[cm]?[jt]sx?$/;
export const isSource = (file) => CODE.test(file) || /\.(?:css|json)$/.test(file);
/** The catalog and its data: they show live components and are never what makes one live. */
const CATALOG = /\.example(?:\.client)?\.tsx$|\.example\.module\.css$|\.example-data\.ts$|(?<!\/page)\.dev\.tsx$|^src\/components\/blast-ui\/(?:.*\/)?example-[^/]*$|\/kit\/catalog\/|^src\/app\/dev\//;
/** Kept on purpose, each with its reason. Every other file has to earn its place through a route. */
export const KEPT = new Set([
  // Read by tests alone.
  "src/lib/query/test-client.ts",
  "src/components/blast-ui/spacing-ledger.ts",
  "src/components/blast-ui/spacing-scale.ts",
  // The saved-layout route still validates old Blast mode layouts; its codec's tests drive it through this store.
  "src/components/social/blast-mode/workspace/model.ts",
  // Home's Bridge draws the wiring in `BridgeCard.tsx` and `BridgeForm.tsx`; their money tests still press this first card.
  "src/components/social/bridge/BridgeScreen.tsx",
  // Only the Competitions pages drew it. They are off the site for now (Jose, 2026-12-25) and come back from keep/competitions.
  "src/components/blast-ui/ShellAvatar.tsx",
]);

const isEntry = (file) => (NEXT_FILE.test(file) || OTHER_ENTRY.test(file)) && !TEST.test(file) && !CATALOG.test(file);

const ENDINGS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const EXTENSIONS = ["", ...ENDINGS, ...ENDINGS.map((ending) => "/index" + ending)];

/** Stands for the part of an `import()` template that is only known when it runs. */
const ANY = "\0";

/** The files a name opens: one, or every file a template such as `./panels/${name}.tsx` could mean. */
export function resolve(sources, from, specifier) {
  let target = null;
  if (specifier.startsWith("#web/")) target = specifier.slice(5).replace(/^(?!test\/|scripts\/)/, "src/");
  else if (/^\.{1,2}\//.test(specifier)) target = path.posix.join(path.posix.dirname(from), specifier);
  if (!target) return [];
  if (target.includes(ANY)) {
    const names = new RegExp(`^${target.split(ANY).map(RegExp.escape).join(".*")}$`);
    return [...sources.keys()].filter((file) => EXTENSIONS.some((ending) => file.endsWith(ending) && names.test(file.slice(0, file.length - ending.length))));
  }
  const file = EXTENSIONS.map((extension) => target + extension).find((candidate) => sources.has(candidate));
  return file ? [file] : [];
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

const OPENS = new Set(["import", "require", "require.resolve", "import.meta.resolve"]);

/** `import(x)`, `require(x)` and `new URL(x, import.meta.url)` open a file; any other string is only words. */
function opened(node) {
  if (ts.isCallExpression(node)) return OPENS.has(node.expression.getText()) ? node.arguments[0] : undefined;
  const besideThisFile = ts.isNewExpression(node) && node.expression.getText() === "URL" && node.arguments?.[1]?.getText() === "import.meta.url";
  return besideThisFile ? node.arguments[0] : undefined;
}

/** The name in a string, or in a template that starts in a known folder; brackets and `as` around it change nothing. */
function nameIn(wrapped) {
  const node = ts.skipOuterExpressions(wrapped);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isTemplateExpression(node) || !/^(?:\.{1,2}|#web)\/(?:.*\/)?/.test(node.head.text)) return null;
  return node.head.text + node.templateSpans.map((span) => ANY + span.literal.text).join("");
}

/** `@import`, `composes … from`, `@value … from` and `url()`. */
const CSS_USE = /(?:@import\s+(?:url\(\s*)?|\bfrom\s+|\burl\(\s*)["']?([^"')\s;]+)/g;

/** What a file names: `uses` when it runs, `types` only when it is checked, `computed` paths nobody can follow. */
function readUses(file, text) {
  if (file.endsWith(".json")) return { uses: [], types: [], computed: [], runs: true };
  if (!CODE.test(file)) {
    const uses = [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(CSS_USE)].map(([, name]) => name);
    return { uses, types: [], computed: [], runs: true };
  }
  // Scripts and the Next config open files by plain paths, so there every string counts.
  const everyString = !file.startsWith("src/");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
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
    const target = opened(node);
    if (target) {
      const name = nameIn(target);
      if (name !== null) uses.push(name);
      else if (!everyString || ts.isCallExpression(node)) computed.push(line(node));
    }
    if (everyString && ts.isStringLiteralLike(node)) uses.push(node.text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { uses, types, computed, runs: source.statements.some((statement) => !DECLARES_TYPES.includes(statement.kind)) };
}

function reachable(sources, readsOf, named, entries = [...sources.keys()].filter(isEntry)) {
  const live = new Set(entries);
  for (const file of live) {
    for (const specifier of named(readsOf(file))) {
      // The Next config swaps in an end-to-end stub for one run; what only that stub opens, no trader can.
      for (const target of resolve(sources, file, specifier)) if (!TEST.test(target)) live.add(target);
    }
  }
  return live;
}

/**
 * `sources`: path in `apps/web` → text. A type import keeps a file of types, never one that runs: a component is not
 * used because its props are. `computed` lists each `import()`, and in the app each `new URL()`, whose folder is not written down: what it opens cannot
 * be known, so nothing may be called unreachable until it names one.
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
    computed: [...runs].flatMap((file) => readsOf(file).computed.map((line) => `${file}:${line}`)).sort(),
    unreachable: [...sources.keys()].filter((file) => file.startsWith("src/") && !file.endsWith(".json")
      && !live(file) && !TEST.test(file) && !CATALOG.test(file) && !kept.has(file)).sort(),
  };
}

/**
 * Each page a trader can open, by its address, with every file it draws from. A stored copy (`shared-page`) is the same
 * page as its original. Layouts are left out: they belong to every page.
 */
export function filesByPage(sources) {
  const read = new Map();
  const readsOf = (file) => read.get(file) ?? read.set(file, readUses(file, sources.get(file))).get(file);
  const pages = new Map();
  for (const file of [...sources.keys()].filter((name) => isEntry(name) && /\/page\.tsx$/.test(name)).sort()) {
    const address = file.slice("src/app".length, -"/page.tsx".length).replace(/\/(?:\([^/]*\)|@[^/]*|shared-page|\[layout\])(?=\/|$)/g, "") || "/";
    pages.set(address, new Set([...pages.get(address) ?? [], ...reachable(sources, readsOf, ({ uses }) => uses, [file])]));
  }
  return pages;
}

export function webSources() {
  const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
  const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"], { cwd: web, maxBuffer: 1 << 28 }).split("\0");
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
  for (const place of computed) console.log(`apps/web/${place} imports a computed path. Name its folder, so this check can follow it.`);
  if (computed.length === 0) for (const file of unreachable) console.log(`apps/web/${file}`);
  if (computed.length === 0 && unreachable.length) {
    console.log(`${unreachable.length} web files no route can reach. Delete each with its tests and catalog example, or mount it.`);
  }
  const clean = computed.length === 0 && unreachable.length === 0;
  if (clean) console.log("Every web file is reachable from a route.");
  process.exitCode = clean ? 0 : 1;
}
